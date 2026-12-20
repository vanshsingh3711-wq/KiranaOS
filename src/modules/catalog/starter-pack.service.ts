import { randomUUID } from "node:crypto";
import { z } from "zod";
import { DEFAULT_PRODUCT_CATEGORIES, DEFAULT_UNITS } from "@/modules/accounting/coa-seed";
import { createProduct } from "@/modules/catalog/product.service";
import { recordOpeningStock } from "@/modules/inventory/inventory.service";
import { prisma } from "@/shared/db/prisma";
import { KIRANA_STARTER_CATALOG, type KiranaStarterItem } from "./kirana-starter-catalog";

export interface StarterPackRowDto extends KiranaStarterItem {
  alreadyExists: boolean;
}

export const importStarterPackSchema = z.object({
  items: z
    .array(
      z.object({
        code: z.string().trim().min(1).max(64),
        sellingPrice: z.coerce.number().finite().min(0).max(1_000_000).optional(),
        mrp: z.coerce.number().finite().min(0).max(1_000_000).optional(),
        openingStockQty: z.coerce.number().finite().min(0).max(100_000).optional().default(0),
      }),
    )
    .min(1, "Select at least one item to add")
    .max(150),
});

export type ImportStarterPackInput = z.infer<typeof importStarterPackSchema>;

export async function getStarterPackForStore(storeId: string): Promise<{
  categories: string[];
  items: StarterPackRowDto[];
}> {
  const existingProducts = await prisma.product.findMany({
    where: { storeId },
    select: { name: true, barcode: true },
  });

  const existingNames = new Set(existingProducts.map((p) => p.name.trim().toLowerCase()));
  const existingBarcodes = new Set(
    existingProducts.flatMap((p) => (p.barcode ? [p.barcode.trim()] : [])),
  );

  const items: StarterPackRowDto[] = KIRANA_STARTER_CATALOG.map((item) => ({
    ...item,
    alreadyExists:
      existingNames.has(item.name.trim().toLowerCase()) ||
      Boolean(item.barcode && existingBarcodes.has(item.barcode)),
  }));

  return {
    categories: DEFAULT_PRODUCT_CATEGORIES.map((c) => c.name),
    items,
  };
}

/**
 * Ensures missing default categories & units exist for the store, then imports
 * selected starter items via the existing validated `createProduct()` and
 * `recordOpeningStock()` services (zero duplicate accounting/inventory logic).
 */
export async function importStarterPackProducts(params: {
  storeId: string;
  actorUserId: string;
  canViewCost: boolean;
  input: ImportStarterPackInput;
}): Promise<{
  addedCount: number;
  skippedCount: number;
  failedCount: number;
  errors: Array<{ code: string; message: string }>;
}> {
  const { storeId, actorUserId, canViewCost, input } = params;

  // Ensure default units & categories exist (helpful for stores created before auto-seed)
  await prisma.$transaction(async (tx) => {
    await tx.unitOfMeasure.createMany({
      data: DEFAULT_UNITS.map((u) => ({
        storeId,
        code: u.code,
        name: u.name,
        symbol: u.symbol,
        isDiscrete: u.isDiscrete,
        measurementType: u.measurementType,
      })),
      skipDuplicates: true,
    });
    await tx.category.createMany({
      data: DEFAULT_PRODUCT_CATEGORIES.map((cat) => ({
        storeId,
        name: cat.name,
        slug: cat.slug,
        isActive: true,
      })),
      skipDuplicates: true,
    });
  });

  const [categories, units, existingProducts] = await Promise.all([
    prisma.category.findMany({ where: { storeId }, select: { id: true, name: true } }),
    prisma.unitOfMeasure.findMany({ where: { storeId }, select: { id: true, code: true } }),
    prisma.product.findMany({ where: { storeId }, select: { name: true, barcode: true } }),
  ]);

  const catByName = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.id]));
  const unitByCode = new Map(units.map((u) => [u.code.toLowerCase(), u.id]));
  const existingNames = new Set(existingProducts.map((p) => p.name.trim().toLowerCase()));
  const existingBarcodes = new Set(
    existingProducts.flatMap((p) => (p.barcode ? [p.barcode.trim()] : [])),
  );
  const catalogByCode = new Map(KIRANA_STARTER_CATALOG.map((item) => [item.code, item]));

  let addedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  const errors: Array<{ code: string; message: string }> = [];

  for (const selection of input.items) {
    const def = catalogByCode.get(selection.code);
    if (!def) {
      failedCount += 1;
      errors.push({ code: selection.code, message: "Unknown starter pack code" });
      continue;
    }

    const nameKey = def.name.trim().toLowerCase();
    if (
      existingNames.has(nameKey) ||
      (def.barcode && existingBarcodes.has(def.barcode))
    ) {
      skippedCount += 1;
      continue;
    }

    const categoryId = catByName.get(def.categoryName.toLowerCase()) ?? categories[0]?.id;
    if (!categoryId) {
      failedCount += 1;
      errors.push({ code: def.code, message: "Missing category" });
      continue;
    }

    let baseUnitId: string | undefined;
    let defaultPurchaseUnitId: string | undefined;
    let defaultSaleUnitId: string | undefined;
    let factor = 1;
    let measurementType: "COUNT" | "MASS" | "VOLUME" = "COUNT";
    let isLoose = false;

    if (def.unitPreset === "LOOSE_MASS") {
      baseUnitId = unitByCode.get("g");
      defaultPurchaseUnitId = unitByCode.get("kg");
      defaultSaleUnitId = unitByCode.get("kg");
      factor = 1000;
      measurementType = "MASS";
      isLoose = true;
    } else if (def.unitPreset === "LOOSE_VOLUME") {
      baseUnitId = unitByCode.get("ml");
      defaultPurchaseUnitId = unitByCode.get("l");
      defaultSaleUnitId = unitByCode.get("l");
      factor = 1000;
      measurementType = "VOLUME";
      isLoose = true;
    } else {
      const pcs = unitByCode.get("pcs") ?? units[0]?.id;
      baseUnitId = pcs;
      defaultPurchaseUnitId = pcs;
      defaultSaleUnitId = pcs;
    }

    if (!baseUnitId || !defaultPurchaseUnitId || !defaultSaleUnitId) {
      failedCount += 1;
      errors.push({ code: def.code, message: "Store units not initialized" });
      continue;
    }

    const sellingPrice =
      selection.sellingPrice !== undefined && selection.sellingPrice >= 0
        ? selection.sellingPrice
        : def.sellingPrice;
    const mrp =
      selection.mrp !== undefined && selection.mrp >= sellingPrice
        ? selection.mrp
        : Math.max(def.mrp, sellingPrice);

    try {
      const created = await createProduct({
        storeId,
        actorUserId,
        idempotencyKey: `starter-${def.code}-${randomUUID()}`,
        canViewCost,
        input: {
          name: def.name,
          brand: def.brand,
          categoryId,
          preferredSupplierId: null,
          searchAliases: def.searchAliases,
          sku: "",
          barcode: def.barcode,
          hsnCode: def.hsnCode,
          baseUnitId,
          defaultPurchaseUnitId,
          purchaseToBaseFactor: factor,
          defaultSaleUnitId,
          saleToBaseFactor: factor,
          purchasePrice: def.purchasePrice,
          mrp,
          sellingPrice,
          taxMode: def.taxMode,
          gstRate: def.gstRate,
          minStockLevel: def.minStockLevel,
          measurementType,
          isLoose,
          allowMixedDomainConversion: false,
          trackBatches: false,
          trackExpiry: false,
          imageUrl: `/starter-products/${def.code.toLowerCase()}.jpg`,
          onlineVisible: true,
          onlineDescription: def.onlineDescription ?? null,
          maxOrderQty: null,
          onlinePriceOverride: null,
          isActive: true,
          alternateUnits: [],
        },
      });

      existingNames.add(nameKey);
      if (created.data.barcode) existingBarcodes.add(created.data.barcode);
      addedCount += 1;

      if (selection.openingStockQty && selection.openingStockQty > 0) {
        await recordOpeningStock({
          storeId,
          actorUserId,
          idempotencyKey: `starter-stock-${created.data.id}`,
          canViewCost,
          input: {
            productId: created.data.id,
            unitId: defaultSaleUnitId,
            qty: String(selection.openingStockQty),
            unitCost: def.purchasePrice.toFixed(2),
            notes: "Initial stock from Kirana Starter Pack",
          },
        }).catch(() => {
          // Product creation succeeded; ignore optional opening-stock warning
        });
      }
    } catch (err) {
      failedCount += 1;
      errors.push({
        code: def.code,
        message: err instanceof Error ? err.message : "Could not add item",
      });
    }
  }

  return { addedCount, skippedCount, failedCount, errors };
}
