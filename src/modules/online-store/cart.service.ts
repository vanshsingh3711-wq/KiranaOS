import { randomBytes } from "node:crypto";
import type Decimal from "decimal.js";
import { z } from "zod";
import { convertToBaseQty, deriveEquivalentUnitPrice, roundConversionFactor } from "@/modules/catalog/units";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { computePosSaleTotals } from "@/modules/pos/pricing";
import type { DbTransactionClient } from "@/shared/db/prisma";
import { withTenantTx } from "@/shared/db/tenant-tx";
import {
  formatFixedMoney,
  formatFixedQty,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";
import {
  businessRuleError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";

export const putCartItemSchema = z.object({
  productId: z.string().uuid("Invalid product ID"),
  unitId: z.string().uuid("Invalid unit ID"),
  unitQty: z
    .union([z.string(), z.number()])
    .transform((v) => (typeof v === "number" ? String(v) : v.trim()))
    .refine((v) => /^\d+(\.\d{1,3})?$/.test(v) && Number(v) >= 0 && Number(v) <= 100000, {
      message: "Quantity must be zero or a valid positive number",
    }),
});

export type PutCartItemInput = z.infer<typeof putCartItemSchema>;

export interface StorefrontCartLineDto {
  itemId: string;
  productId: string;
  productName: string;
  sku: string;
  imageUrl: string | null;
  isLoose: boolean;
  unitId: string;
  unitName: string;
  unitSymbol: string;
  unitQty: string;
  baseQty: string;
  conversionFactor: string;
  unitPrice: string;
  mrp: string;
  lineSavings: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: string;
  taxAmount: string;
  lineTotal: string;
  availableUnitQty: string;
  maxOrderQty: string | null;
  isAvailable: boolean;
  warning: string | null;
}

export interface StorefrontCartDto {
  cartId: string | null;
  storeId: string;
  storeSlug: string;
  itemCount: number;
  items: StorefrontCartLineDto[];
  itemsSubtotal: string;
  totalMrpSavings: string;
  taxableAmount: string;
  taxAmount: string;
  minOrderAmount: string;
  minOrderRemaining: string;
  meetsMinOrder: boolean;
  estimatedDeliveryFee: string;
  freeDeliveryAbove: string | null;
  estimatedTotalWithDelivery: string;
  hasAvailabilityIssues: boolean;
  onlineOrderingEnabled: boolean;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
}

export function generateGuestCartToken(): string {
  return randomBytes(24).toString("base64url");
}

function emptyCartDto(store: NonNullable<Awaited<ReturnType<typeof resolvePublicStoreBySlug>>>): StorefrontCartDto {
  const minOrder = roundMoney(store.dto.minOrderAmount);
  return {
    cartId: null,
    storeId: store.storeId,
    storeSlug: store.dto.slug,
    itemCount: 0,
    items: [],
    itemsSubtotal: "0.00",
    totalMrpSavings: "0.00",
    taxableAmount: "0.00",
    taxAmount: "0.00",
    minOrderAmount: formatFixedMoney(minOrder),
    minOrderRemaining: formatFixedMoney(minOrder),
    meetsMinOrder: minOrder.isZero(),
    estimatedDeliveryFee: "0.00",
    freeDeliveryAbove: store.dto.freeDeliveryAbove,
    estimatedTotalWithDelivery: "0.00",
    hasAvailabilityIssues: false,
    onlineOrderingEnabled: store.dto.onlineOrderingEnabled,
    deliveryEnabled: store.dto.deliveryEnabled,
    pickupEnabled: store.dto.pickupEnabled,
  };
}

export async function loadCartDtoInTx(
  tx: DbTransactionClient,
  store: NonNullable<Awaited<ReturnType<typeof resolvePublicStoreBySlug>>>,
  identity: { customerAccountId?: string | null; guestToken?: string | null },
): Promise<StorefrontCartDto> {
  const storeMeta = await tx.store.findUniqueOrThrow({
    where: { id: store.storeId },
    select: {
      gstRegistrationType: true,
      minOrderAmount: true,
      deliveryFee: true,
      freeDeliveryAbove: true,
      deliveryEnabled: true,
      pickupEnabled: true,
      onlineOrderingEnabled: true,
    },
  });

  const cart = identity.customerAccountId
    ? await tx.onlineCart.findUnique({
        where: {
          storeId_customerAccountId: {
            storeId: store.storeId,
            customerAccountId: identity.customerAccountId,
          },
        },
        include: {
          items: {
            orderBy: [{ createdAt: "asc" }],
            include: {
              unit: { select: { id: true, name: true, symbol: true, code: true } },
              product: {
                include: {
                  inventoryBalance: { select: { onHandQty: true, reservedQty: true } },
                  productUnits: true,
                },
              },
            },
          },
        },
      })
    : identity.guestToken
      ? await tx.onlineCart.findFirst({
          where: {
            storeId: store.storeId,
            guestToken: identity.guestToken,
          },
          include: {
            items: {
              orderBy: [{ createdAt: "asc" }],
              include: {
                unit: { select: { id: true, name: true, symbol: true, code: true } },
                product: {
                  include: {
                    inventoryBalance: { select: { onHandQty: true, reservedQty: true } },
                    productUnits: true,
                  },
                },
              },
            },
          },
        })
      : null;

  if (!cart || cart.items.length === 0) {
    return emptyCartDto(store);
  }

  // Group total base qty per product across lines to check cumulative availability
  const totalBaseByProduct = new Map<string, Decimal>();
  const resolvedLines = cart.items.map((item) => {
    const product = item.product;
    const unitLink = product.productUnits.find((pu) => pu.unitId === item.unitId);
    const defaultSaleLink =
      product.productUnits.find(
        (pu) => pu.unitId === product.defaultSaleUnitId || pu.isDefaultSale,
      ) ?? product.productUnits[0];

    const defaultSaleFactor = defaultSaleLink
      ? roundConversionFactor(defaultSaleLink.factorToBase.toFixed(6))
      : toDecimal(1);
    const factorToBase = unitLink
      ? roundConversionFactor(unitLink.factorToBase.toFixed(6))
      : toDecimal(1);

    const unitQty = roundQty(item.unitQty.toFixed(3));
    const baseQty = convertToBaseQty(unitQty, factorToBase);
    totalBaseByProduct.set(
      product.id,
      (totalBaseByProduct.get(product.id) ?? toDecimal(0)).plus(baseQty),
    );

    const baseSelling = roundMoney(
      (product.onlinePriceOverride ?? product.sellingPrice).toFixed(2),
    );
    const unitPrice =
      product.onlinePriceOverride === null && unitLink?.unitSellingPrice !== null && unitLink?.unitSellingPrice !== undefined
        ? roundMoney(unitLink.unitSellingPrice.toFixed(2))
        : deriveEquivalentUnitPrice(baseSelling, defaultSaleFactor, factorToBase);

    const unitMrp =
      unitLink?.unitMrp !== null && unitLink?.unitMrp !== undefined
        ? roundMoney(unitLink.unitMrp.toFixed(2))
        : deriveEquivalentUnitPrice(product.mrp.toFixed(2), defaultSaleFactor, factorToBase);

    return {
      item,
      product,
      unitLink,
      defaultSaleFactor,
      factorToBase,
      unitQty,
      baseQty,
      unitPrice,
      unitMrp,
    };
  });

  const totals = computePosSaleTotals({
    gstRegistrationType: storeMeta.gstRegistrationType,
    billDiscountAmount: 0,
    applyRoundOff: false,
    lines: resolvedLines.map((l) => ({
      unitQty: l.unitQty,
      conversionFactor: l.factorToBase,
      unitPrice: l.unitPrice,
      lineDiscountAmount: 0,
      taxMode: l.product.taxMode,
      gstRate: l.product.gstRate.toFixed(2),
    })),
  });

  let totalMrpSavings = toDecimal(0);
  let hasAvailabilityIssues = false;

  const lineDtos: StorefrontCartLineDto[] = resolvedLines.map((l, idx) => {
    const computed = totals.lines[idx]!;
    const lineSavingsDec = l.unitMrp.greaterThan(l.unitPrice)
      ? roundMoney(l.unitMrp.minus(l.unitPrice).times(l.unitQty))
      : toDecimal(0);
    totalMrpSavings = totalMrpSavings.plus(lineSavingsDec);

    const onHand = toDecimal(l.product.inventoryBalance?.onHandQty.toFixed(3) ?? "0");
    const reserved = toDecimal(l.product.inventoryBalance?.reservedQty.toFixed(3) ?? "0");
    const availableBase = roundQty(onHand.minus(reserved).greaterThan(0) ? onHand.minus(reserved) : 0);
    const availableUnitQty = l.factorToBase.greaterThan(0)
      ? roundQty(availableBase.dividedBy(l.factorToBase))
      : availableBase;

    const totalProdBase = totalBaseByProduct.get(l.product.id) ?? l.baseQty;
    const saleUnitQty = l.defaultSaleFactor.greaterThan(0)
      ? roundQty(l.baseQty.dividedBy(l.defaultSaleFactor))
      : l.unitQty;

    let warning: string | null = null;
    if (!l.product.isActive || !l.product.onlineVisible) {
      warning = "Product is no longer available online";
    } else if (!l.unitLink) {
      warning = "Selected unit is no longer available";
    } else if (totalProdBase.greaterThan(availableBase)) {
      warning = `Only ${formatFixedQty(availableUnitQty)} ${l.item.unit.symbol} currently in stock`;
    } else if (
      l.product.maxOrderQty !== null &&
      saleUnitQty.greaterThan(toDecimal(l.product.maxOrderQty.toFixed(3)))
    ) {
      warning = `Exceeds max order limit`;
    }

    if (warning) {
      hasAvailabilityIssues = true;
    }

    return {
      itemId: l.item.id,
      productId: l.product.id,
      productName: l.product.name,
      sku: l.product.sku,
      imageUrl: l.product.imageUrl,
      isLoose: l.product.isLoose,
      unitId: l.item.unit.id,
      unitName: l.item.unit.name,
      unitSymbol: l.item.unit.symbol,
      unitQty: formatFixedQty(l.unitQty),
      baseQty: formatFixedQty(l.baseQty),
      conversionFactor: l.factorToBase.toFixed(6),
      unitPrice: formatFixedMoney(l.unitPrice),
      mrp: formatFixedMoney(l.unitMrp),
      lineSavings: formatFixedMoney(lineSavingsDec),
      taxMode: l.product.taxMode,
      gstRate: l.product.gstRate.toFixed(2),
      taxAmount: formatFixedMoney(computed.taxAmount),
      lineTotal: formatFixedMoney(computed.lineTotal),
      availableUnitQty: formatFixedQty(availableUnitQty),
      maxOrderQty: l.product.maxOrderQty ? formatFixedQty(l.product.maxOrderQty.toFixed(3)) : null,
      isAvailable: warning === null,
      warning,
    };
  });

  const itemsSubtotal = roundMoney(totals.grandTotal);
  const minOrderDec = roundMoney(storeMeta.minOrderAmount.toFixed(2));
  const minOrderRemaining = itemsSubtotal.lessThan(minOrderDec)
    ? roundMoney(minOrderDec.minus(itemsSubtotal))
    : toDecimal(0);
  const meetsMinOrder = itemsSubtotal.greaterThanOrEqualTo(minOrderDec);

  const deliveryFeeDec = roundMoney(storeMeta.deliveryFee.toFixed(2));
  const freeAboveDec = storeMeta.freeDeliveryAbove
    ? roundMoney(storeMeta.freeDeliveryAbove.toFixed(2))
    : null;
  const estimatedDeliveryFee = !storeMeta.deliveryEnabled
    ? toDecimal(0)
    : freeAboveDec !== null && itemsSubtotal.greaterThanOrEqualTo(freeAboveDec)
      ? toDecimal(0)
      : deliveryFeeDec;

  const estimatedTotalWithDelivery = roundMoney(itemsSubtotal.plus(estimatedDeliveryFee));

  return {
    cartId: cart.id,
    storeId: store.storeId,
    storeSlug: store.dto.slug,
    itemCount: lineDtos.length,
    items: lineDtos,
    itemsSubtotal: formatFixedMoney(itemsSubtotal),
    totalMrpSavings: formatFixedMoney(roundMoney(totalMrpSavings)),
    taxableAmount: formatFixedMoney(totals.taxableAmount),
    taxAmount: formatFixedMoney(totals.taxAmount),
    minOrderAmount: formatFixedMoney(minOrderDec),
    minOrderRemaining: formatFixedMoney(minOrderRemaining),
    meetsMinOrder,
    estimatedDeliveryFee: formatFixedMoney(estimatedDeliveryFee),
    freeDeliveryAbove: freeAboveDec ? formatFixedMoney(freeAboveDec) : null,
    estimatedTotalWithDelivery: formatFixedMoney(estimatedTotalWithDelivery),
    hasAvailabilityIssues,
    onlineOrderingEnabled: storeMeta.onlineOrderingEnabled,
    deliveryEnabled: storeMeta.deliveryEnabled,
    pickupEnabled: storeMeta.pickupEnabled,
  };
}

export async function getStorefrontCart(params: {
  slug: string;
  customerAccountId?: string | null;
  guestToken?: string | null;
}): Promise<StorefrontCartDto> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  return withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, (tx) =>
    loadCartDtoInTx(tx, store, {
      customerAccountId: params.customerAccountId,
      guestToken: params.guestToken,
    }),
  );
}

export async function putStorefrontCartItem(params: {
  slug: string;
  customerAccountId?: string | null;
  guestToken?: string | null;
  input: PutCartItemInput;
}): Promise<{ cart: StorefrontCartDto; activeGuestToken: string | null }> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  const unitQtyDec = roundQty(params.input.unitQty);
  const customerId = params.customerAccountId ?? null;
  const activeGuestToken = customerId
    ? null
    : params.guestToken?.trim() || generateGuestCartToken();

  const cart = await withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
    const product = await tx.product.findFirst({
      where: {
        id: params.input.productId,
        storeId: store.storeId,
        isActive: true,
        onlineVisible: true,
      },
      include: {
        inventoryBalance: { select: { onHandQty: true, reservedQty: true } },
        productUnits: {
          include: { unit: { select: { id: true, symbol: true } } },
        },
      },
    });
    if (!product) {
      throw notFoundError("Product not available in this store");
    }

    const unitLink = product.productUnits.find((pu) => pu.unitId === params.input.unitId);
    if (!unitLink) {
      throw validationError("Selected unit is not valid for this product");
    }

    let existingCart = customerId
      ? await tx.onlineCart.findUnique({
          where: {
            storeId_customerAccountId: {
              storeId: store.storeId,
              customerAccountId: customerId,
            },
          },
          include: { items: true },
        })
      : activeGuestToken
        ? await tx.onlineCart.findFirst({
            where: {
              storeId: store.storeId,
              guestToken: activeGuestToken,
            },
            include: { items: true },
          })
        : null;

    if (unitQtyDec.isZero()) {
      if (existingCart) {
        await tx.onlineCartItem.deleteMany({
          where: {
            cartId: existingCart.id,
            productId: params.input.productId,
            unitId: params.input.unitId,
          },
        });
      }
      return loadCartDtoInTx(tx, store, {
        customerAccountId: customerId,
        guestToken: activeGuestToken,
      });
    }

    if (!store.dto.onlineOrderingEnabled) {
      throw businessRuleError(
        "VALIDATION_ERROR",
        "Online ordering is currently paused by this store",
      );
    }

    const defaultSaleLink =
      product.productUnits.find(
        (pu) => pu.unitId === product.defaultSaleUnitId || pu.isDefaultSale,
      ) ?? product.productUnits[0];
    const defaultSaleFactor = defaultSaleLink
      ? roundConversionFactor(defaultSaleLink.factorToBase.toFixed(6))
      : toDecimal(1);
    const factorToBase = roundConversionFactor(unitLink.factorToBase.toFixed(6));

    const newBaseQty = convertToBaseQty(unitQtyDec, factorToBase);
    const newSaleQty = roundQty(newBaseQty.dividedBy(defaultSaleFactor));

    if (
      product.maxOrderQty !== null &&
      newSaleQty.greaterThan(toDecimal(product.maxOrderQty.toFixed(3)))
    ) {
      throw businessRuleError(
        "VALIDATION_ERROR",
        `Maximum allowed quantity for ${product.name} is ${product.maxOrderQty.toFixed(3)} per order`,
      );
    }

    const otherLinesBaseQty = (existingCart?.items ?? [])
      .filter(
        (i) =>
          i.productId === product.id &&
          !(i.productId === params.input.productId && i.unitId === params.input.unitId),
      )
      .reduce((acc, i) => {
        const link = product.productUnits.find((pu) => pu.unitId === i.unitId);
        const f = link ? roundConversionFactor(link.factorToBase.toFixed(6)) : toDecimal(1);
        return acc.plus(convertToBaseQty(roundQty(i.unitQty.toFixed(3)), f));
      }, toDecimal(0));

    const onHand = toDecimal(product.inventoryBalance?.onHandQty.toFixed(3) ?? "0");
    const reserved = toDecimal(product.inventoryBalance?.reservedQty.toFixed(3) ?? "0");
    const availableBase = roundQty(onHand.minus(reserved).greaterThan(0) ? onHand.minus(reserved) : 0);

    if (otherLinesBaseQty.plus(newBaseQty).greaterThan(availableBase)) {
      const remainingForLineBase = availableBase.minus(otherLinesBaseQty);
      const maxUnits = remainingForLineBase.greaterThan(0)
        ? roundQty(remainingForLineBase.dividedBy(factorToBase))
        : toDecimal(0);
      throw businessRuleError(
        "INSUFFICIENT_STOCK",
        `Only ${formatFixedQty(maxUnits)} ${unitLink.unit.symbol} of ${product.name} currently in stock`,
      );
    }

    if (!existingCart) {
      existingCart = await tx.onlineCart.create({
        data: {
          tenantId: store.tenantId,
          storeId: store.storeId,
          customerAccountId: customerId,
          guestToken: customerId ? null : activeGuestToken,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
        include: { items: true },
      });
    }

    await tx.onlineCartItem.upsert({
      where: {
        cartId_productId_unitId: {
          cartId: existingCart.id,
          productId: params.input.productId,
          unitId: params.input.unitId,
        },
      },
      update: {
        unitQty: unitQtyDec,
      },
      create: {
        tenantId: store.tenantId,
        storeId: store.storeId,
        cartId: existingCart.id,
        productId: params.input.productId,
        unitId: params.input.unitId,
        unitQty: unitQtyDec,
      },
    });

    return loadCartDtoInTx(tx, store, {
      customerAccountId: customerId,
      guestToken: activeGuestToken,
    });
  });

  return { cart, activeGuestToken };
}

export async function clearStorefrontCart(params: {
  slug: string;
  customerAccountId?: string | null;
  guestToken?: string | null;
}): Promise<StorefrontCartDto> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  return withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
    const existingCart = params.customerAccountId
      ? await tx.onlineCart.findUnique({
          where: {
            storeId_customerAccountId: {
              storeId: store.storeId,
              customerAccountId: params.customerAccountId,
            },
          },
          select: { id: true },
        })
      : params.guestToken
        ? await tx.onlineCart.findFirst({
            where: { storeId: store.storeId, guestToken: params.guestToken },
            select: { id: true },
          })
        : null;

    if (existingCart) {
      await tx.onlineCartItem.deleteMany({
        where: { cartId: existingCart.id },
      });
    }

    return loadCartDtoInTx(tx, store, {
      customerAccountId: params.customerAccountId,
      guestToken: params.guestToken,
    });
  });
}
