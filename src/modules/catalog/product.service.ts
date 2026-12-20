import { MeasurementType, Prisma } from "@prisma/client";
import { recordAuditLog } from "@/modules/audit/audit.service";
import {
  generateInternalBarcode,
  generateProductSku,
} from "@/modules/catalog/product-code-gen";
import type { CreateProductInput, UpdateProductInput } from "@/modules/catalog/product.schema";
import { mapProductDto, type ProductDto } from "@/modules/catalog/product.queries";
import {
  assertCompatibleUnitDomainConversion,
  buildValidatedProductUnits,
  inferUnitMeasurementDomain,
} from "@/modules/catalog/units";
import { roundMoney, roundPct, roundQty } from "@/shared/decimal/money";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import {
  businessRuleError,
  conflictError,
  notFoundError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

async function assertStoreCategoryAndUnitsExist(
  tx: DbTransactionClient,
  storeId: string,
  categoryId: string,
  unitIds: string[],
  preferredSupplierId?: string | null,
): Promise<Array<{ id: string; code: string; symbol: string; measurementType: MeasurementType }>> {
  const category = await tx.category.findFirst({
    where: { id: categoryId, storeId },
    select: { id: true },
  });
  if (!category) {
    throw notFoundError("Category not found in this store");
  }

  if (preferredSupplierId) {
    const sup = await tx.supplier.findFirst({
      where: { id: preferredSupplierId, storeId },
      select: { id: true },
    });
    if (!sup) {
      throw notFoundError("Preferred supplier not found in this store");
    }
  }

  const uniqueUnitIds = Array.from(new Set(unitIds));
  const units = await tx.unitOfMeasure.findMany({
    where: { storeId, id: { in: uniqueUnitIds } },
    select: { id: true, code: true, symbol: true, measurementType: true },
  });
  if (units.length !== uniqueUnitIds.length) {
    throw notFoundError("One or more selected units of measure do not exist in this store");
  }
  return units;
}

async function assertBarcodesUniqueInStore(
  tx: DbTransactionClient,
  storeId: string,
  primaryBarcode: string | null,
  unitBarcodes: string[],
  excludeProductId?: string,
): Promise<void> {
  const allBarcodes = [
    ...(primaryBarcode ? [primaryBarcode] : []),
    ...unitBarcodes,
  ];
  if (allBarcodes.length === 0) {
    return;
  }

  const conflictProduct = await tx.product.findFirst({
    where: {
      storeId,
      barcode: { in: allBarcodes },
      ...(excludeProductId ? { id: { not: excludeProductId } } : {}),
    },
    select: { id: true, barcode: true },
  });
  if (conflictProduct) {
    throw conflictError(
      "CONFLICT",
      `Barcode "${conflictProduct.barcode}" is already assigned to another product`,
    );
  }

  const conflictUnit = await tx.productUnit.findFirst({
    where: {
      storeId,
      unitBarcode: { in: allBarcodes },
      ...(excludeProductId ? { productId: { not: excludeProductId } } : {}),
    },
    select: { id: true, unitBarcode: true },
  });
  if (conflictUnit) {
    throw conflictError(
      "CONFLICT",
      `Barcode "${conflictUnit.unitBarcode}" is already assigned to a product unit`,
    );
  }
}

async function allocateUniqueInternalBarcode(
  tx: DbTransactionClient,
  storeId: string,
): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = generateInternalBarcode();
    const [existingProd, existingUnit] = await Promise.all([
      tx.product.findFirst({
        where: { storeId, barcode: candidate },
        select: { id: true },
      }),
      tx.productUnit.findFirst({
        where: { storeId, unitBarcode: candidate },
        select: { id: true },
      }),
    ]);
    if (!existingProd && !existingUnit) {
      return candidate;
    }
  }
  return generateInternalBarcode();
}

async function allocateUniqueSku(
  tx: DbTransactionClient,
  storeId: string,
  productName: string,
): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = generateProductSku(productName);
    const existing = await tx.product.findFirst({
      where: { storeId, sku: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }
  return `ITEM-${Date.now().toString(36).toUpperCase()}`;
}

/**
 * Checks whether immutable StockMovement entries exist for a product before
 * allowing base unit changes.
 */
async function hasStockMovementsForProduct(
  tx: DbTransactionClient,
  storeId: string,
  productId: string,
): Promise<boolean> {
  const count = await tx.stockMovement.count({
    where: { storeId, productId },
  });
  return count > 0;
}

const PRODUCT_INCLUDE = {
  category: { select: { id: true, name: true } },
  baseUnit: { select: { id: true, code: true, name: true, symbol: true } },
  defaultPurchaseUnit: { select: { id: true, code: true, name: true, symbol: true } },
  defaultSaleUnit: { select: { id: true, code: true, name: true, symbol: true } },
  productUnits: {
    include: {
      unit: { select: { id: true, code: true, name: true, symbol: true } },
    },
    orderBy: [{ isBase: "desc" as const }, { factorToBase: "asc" as const }],
  },
};

export async function createProduct(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreateProductInput;
  canViewCost: boolean;
}): Promise<{ data: ProductDto; statusCode: number; replayed: boolean }> {
  const { storeId, idempotencyKey, input, canViewCost } = params;

  const unitRows = buildValidatedProductUnits({
    baseUnitId: input.baseUnitId,
    defaultPurchaseUnitId: input.defaultPurchaseUnitId,
    purchaseToBaseFactor: input.purchaseToBaseFactor,
    defaultSaleUnitId: input.defaultSaleUnitId,
    saleToBaseFactor: input.saleToBaseFactor,
    primaryBarcode: input.barcode ?? null,
    alternateUnits: input.alternateUnits,
  });

  try {
    return await prisma.$transaction(async (tx) => {
      return withIdempotency(tx, {
        storeId,
        key: idempotencyKey,
        endpoint: "POST:/api/v1/products",
        payload: input,
        statusCode: 201,
        execute: async () => {
          const storeUnits = await assertStoreCategoryAndUnitsExist(
            tx,
            storeId,
            input.categoryId,
            unitRows.map((u) => u.unitId),
            input.preferredSupplierId,
          );

          assertCompatibleUnitDomainConversion({
            units: storeUnits,
            allowMixedDomainConversion: input.allowMixedDomainConversion,
          });

          const baseUnitMeta = storeUnits.find((u) => u.id === input.baseUnitId);
          const resolvedDomain =
            input.measurementType ??
            inferUnitMeasurementDomain(
              baseUnitMeta?.code ?? baseUnitMeta?.symbol ?? "",
              baseUnitMeta?.measurementType,
            );
          const resolvedIsLoose =
            input.isLoose ?? (resolvedDomain === "MASS" || resolvedDomain === "VOLUME");

          const resolvedSku =
            input.sku && input.sku.trim().length > 0
              ? input.sku.trim().toUpperCase()
              : await allocateUniqueSku(tx, storeId, input.name);

          const resolvedBarcode =
            input.barcode && input.barcode.trim().length > 0
              ? input.barcode.trim()
              : await allocateUniqueInternalBarcode(tx, storeId);

          await assertBarcodesUniqueInStore(
            tx,
            storeId,
            resolvedBarcode,
            unitRows.flatMap((u) => (u.unitBarcode ? [u.unitBarcode] : [])),
          );

          const created = await tx.product.create({
            data: {
              storeId,
              categoryId: input.categoryId,
              preferredSupplierId: input.preferredSupplierId ?? null,
              name: input.name,
              brand: input.brand ?? null,
              searchAliases: input.searchAliases ?? null,
              sku: resolvedSku,
              barcode: resolvedBarcode,
              hsnCode: input.hsnCode ?? null,
              baseUnitId: input.baseUnitId,
              defaultPurchaseUnitId: input.defaultPurchaseUnitId,
              defaultSaleUnitId: input.defaultSaleUnitId,
              purchasePrice: roundMoney(input.purchasePrice),
              mrp: roundMoney(input.mrp),
              sellingPrice: roundMoney(input.sellingPrice),
              taxMode: input.taxMode,
              gstRate: roundPct(input.gstRate),
              minStockLevel: roundQty(input.minStockLevel),
              measurementType: resolvedDomain,
              isLoose: resolvedIsLoose,
              allowMixedDomainConversion: input.allowMixedDomainConversion ?? false,
              trackBatches: input.trackBatches,
              trackExpiry: input.trackExpiry,
              imageUrl: input.imageUrl ?? null,
              onlineVisible: input.onlineVisible ?? true,
              onlineDescription: input.onlineDescription ?? null,
              maxOrderQty:
                input.maxOrderQty !== null && input.maxOrderQty !== undefined
                  ? roundQty(input.maxOrderQty)
                  : null,
              onlinePriceOverride:
                input.onlinePriceOverride !== null && input.onlinePriceOverride !== undefined
                  ? roundMoney(input.onlinePriceOverride)
                  : null,
              isActive: input.isActive,
              productUnits: {
                create: unitRows.map((u) => ({
                  storeId,
                  unitId: u.unitId,
                  factorToBase: u.factorToBase,
                  isBase: u.isBase,
                  isDefaultPurchase: u.isDefaultPurchase,
                  isDefaultSale: u.isDefaultSale,
                  unitBarcode: u.unitBarcode,
                  unitMrp: u.unitMrp,
                  unitSellingPrice: u.unitSellingPrice,
                })),
              },
              inventoryBalance: {
                create: {
                  storeId,
                },
              },
            },
            include: PRODUCT_INCLUDE,
          });

          return mapProductDto(created, { canViewCost, isBaseUnitLocked: false });
        },
      });
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw conflictError("CONFLICT", "Product SKU or barcode already exists in this store");
    }
    throw err;
  }
}

export async function updateProduct(params: {
  storeId: string;
  productId: string;
  actorUserId: string;
  input: UpdateProductInput;
  canViewCost: boolean;
  ipAddress?: string | null;
}): Promise<ProductDto> {
  const { storeId, productId, actorUserId, input, canViewCost, ipAddress } = params;

  const unitRows = buildValidatedProductUnits({
    baseUnitId: input.baseUnitId,
    defaultPurchaseUnitId: input.defaultPurchaseUnitId,
    purchaseToBaseFactor: input.purchaseToBaseFactor,
    defaultSaleUnitId: input.defaultSaleUnitId,
    saleToBaseFactor: input.saleToBaseFactor,
    primaryBarcode: input.barcode ?? null,
    alternateUnits: input.alternateUnits,
  });

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.product.findFirst({
        where: { id: productId, storeId },
        include: PRODUCT_INCLUDE,
      });

      if (!existing) {
        throw notFoundError("Product not found");
      }

      const hasMovements = await hasStockMovementsForProduct(tx, storeId, productId);
      if (hasMovements && input.baseUnitId !== existing.baseUnitId) {
        throw businessRuleError(
          "UNIT_LOCKED",
          "Base unit cannot be changed after stock movements exist",
        );
      }

      const storeUnits = await assertStoreCategoryAndUnitsExist(
        tx,
        storeId,
        input.categoryId,
        unitRows.map((u) => u.unitId),
        input.preferredSupplierId,
      );

      assertCompatibleUnitDomainConversion({
        units: storeUnits,
        allowMixedDomainConversion: input.allowMixedDomainConversion,
      });

      const baseUnitMeta = storeUnits.find((u) => u.id === input.baseUnitId);
      const resolvedDomain =
        input.measurementType ??
        inferUnitMeasurementDomain(
          baseUnitMeta?.code ?? baseUnitMeta?.symbol ?? "",
          baseUnitMeta?.measurementType,
        );
      const resolvedIsLoose =
        input.isLoose ?? (resolvedDomain === "MASS" || resolvedDomain === "VOLUME");

      await assertBarcodesUniqueInStore(
        tx,
        storeId,
        input.barcode ?? null,
        unitRows.flatMap((u) => (u.unitBarcode ? [u.unitBarcode] : [])),
        productId,
      );

      const beforeDto = mapProductDto(existing, {
        canViewCost: true,
        isBaseUnitLocked: hasMovements,
      });

      await tx.productUnit.deleteMany({ where: { productId } });

      const updated = await tx.product.update({
        where: { id: productId },
        data: {
          categoryId: input.categoryId,
          preferredSupplierId: input.preferredSupplierId ?? null,
          name: input.name,
          brand: input.brand ?? null,
          searchAliases: input.searchAliases ?? null,
          sku:
            input.sku && input.sku.trim().length > 0
              ? input.sku.trim().toUpperCase()
              : existing.sku,
          barcode: input.barcode ?? null,
          hsnCode: input.hsnCode ?? null,
          baseUnitId: input.baseUnitId,
          defaultPurchaseUnitId: input.defaultPurchaseUnitId,
          defaultSaleUnitId: input.defaultSaleUnitId,
          purchasePrice: roundMoney(input.purchasePrice),
          mrp: roundMoney(input.mrp),
          sellingPrice: roundMoney(input.sellingPrice),
          taxMode: input.taxMode,
          gstRate: roundPct(input.gstRate),
          minStockLevel: roundQty(input.minStockLevel),
          measurementType: resolvedDomain,
          isLoose: resolvedIsLoose,
          allowMixedDomainConversion: input.allowMixedDomainConversion ?? false,
          trackBatches: input.trackBatches,
          trackExpiry: input.trackExpiry,
          imageUrl: input.imageUrl ?? null,
          onlineVisible: input.onlineVisible ?? true,
          onlineDescription: input.onlineDescription ?? null,
          maxOrderQty:
            input.maxOrderQty !== null && input.maxOrderQty !== undefined
              ? roundQty(input.maxOrderQty)
              : null,
          onlinePriceOverride:
            input.onlinePriceOverride !== null && input.onlinePriceOverride !== undefined
              ? roundMoney(input.onlinePriceOverride)
              : null,
          isActive: input.isActive,
          productUnits: {
            create: unitRows.map((u) => ({
              storeId,
              unitId: u.unitId,
              factorToBase: u.factorToBase,
              isBase: u.isBase,
              isDefaultPurchase: u.isDefaultPurchase,
              isDefaultSale: u.isDefaultSale,
              unitBarcode: u.unitBarcode,
              unitMrp: u.unitMrp,
              unitSellingPrice: u.unitSellingPrice,
            })),
          },
        },
        include: PRODUCT_INCLUDE,
      });

      const afterFullDto = mapProductDto(updated, {
        canViewCost: true,
        isBaseUnitLocked: hasMovements,
      });

      const priceChanged =
        beforeDto.purchasePrice !== afterFullDto.purchasePrice ||
        beforeDto.mrp !== afterFullDto.mrp ||
        beforeDto.sellingPrice !== afterFullDto.sellingPrice ||
        JSON.stringify(beforeDto.units.map((u) => [u.unitId, u.unitMrp, u.unitSellingPrice])) !==
          JSON.stringify(afterFullDto.units.map((u) => [u.unitId, u.unitMrp, u.unitSellingPrice]));

      if (priceChanged) {
        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "PRICE_CHANGED",
          entityType: "Product",
          entityId: productId,
          beforeJson: {
            purchasePrice: beforeDto.purchasePrice,
            mrp: beforeDto.mrp,
            sellingPrice: beforeDto.sellingPrice,
          },
          afterJson: {
            purchasePrice: afterFullDto.purchasePrice,
            mrp: afterFullDto.mrp,
            sellingPrice: afterFullDto.sellingPrice,
          },
          ipAddress: ipAddress ?? null,
        });
      }

      const taxChanged =
        beforeDto.taxMode !== afterFullDto.taxMode ||
        beforeDto.gstRate !== afterFullDto.gstRate ||
        beforeDto.hsnCode !== afterFullDto.hsnCode;

      if (taxChanged) {
        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "TAX_CHANGED",
          entityType: "Product",
          entityId: productId,
          beforeJson: {
            taxMode: beforeDto.taxMode,
            gstRate: beforeDto.gstRate,
            hsnCode: beforeDto.hsnCode,
          },
          afterJson: {
            taxMode: afterFullDto.taxMode,
            gstRate: afterFullDto.gstRate,
            hsnCode: afterFullDto.hsnCode,
          },
          ipAddress: ipAddress ?? null,
        });
      }

      const unitsChanged =
        beforeDto.baseUnit.id !== afterFullDto.baseUnit.id ||
        beforeDto.defaultPurchaseUnit.id !== afterFullDto.defaultPurchaseUnit.id ||
        beforeDto.defaultSaleUnit.id !== afterFullDto.defaultSaleUnit.id ||
        JSON.stringify(beforeDto.units.map((u) => [u.unitId, u.factorToBase])) !==
          JSON.stringify(afterFullDto.units.map((u) => [u.unitId, u.factorToBase]));

      if (unitsChanged) {
        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "UNIT_CHANGED",
          entityType: "Product",
          entityId: productId,
          beforeJson: beforeDto.units,
          afterJson: afterFullDto.units,
          ipAddress: ipAddress ?? null,
        });
      }

      return mapProductDto(updated, { canViewCost, isBaseUnitLocked: hasMovements });
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw conflictError("CONFLICT", "Product SKU or barcode already exists in this store");
    }
    throw err;
  }
}
