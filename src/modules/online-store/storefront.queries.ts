import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { deriveEquivalentUnitPrice, roundConversionFactor } from "@/modules/catalog/units";
import { prisma } from "@/shared/db/prisma";
import { withPublicStoreTx } from "@/shared/db/tenant-tx";
import {
  formatFixedMoney,
  formatFixedQty,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";
import { notFoundError, validationError } from "@/shared/errors/domain-error";

export const publicProductsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  categoryId: z.string().uuid().optional(),
  looseOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  inStockOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(48).optional().default(24),
});

export type PublicProductsQuery = z.infer<typeof publicProductsQuerySchema>;

export interface PublicStoreDto {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  address: string | null;
  currency: string;
  timezone: string;
  defaultLocale: "en" | "hi" | "mr";
  onlineOrderingEnabled: boolean;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  minOrderAmount: string;
  deliveryFee: string;
  freeDeliveryAbove: string | null;
  serviceablePincodes: string[];
  estimatedPrepMins: number;
  openingHoursJson: { open?: string; close?: string; note?: string } | null;
  isOpenNow: boolean;
  logoUrl: string | null;
  bannerUrl: string | null;
  description: string | null;
  themeAccentColor: string | null;
}

export interface PublicCategoryDto {
  id: string;
  name: string;
  slug: string;
  productCount: number;
}

export interface PublicProductUnitOption {
  unitId: string;
  code: string;
  name: string;
  symbol: string;
  factorToBase: string;
  isDefaultSale: boolean;
  sellingPrice: string;
  mrp: string;
}

export interface PublicLoosePreset {
  label: string;
  unitId: string;
  unitQty: string;
  qtyBase: string;
  displayQty: string;
  unitSymbol: string;
  price: string;
  inStock: boolean;
}

export type PublicStockStatus = "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";

export interface PublicProductDto {
  id: string;
  name: string;
  brand: string | null;
  sku: string;
  category: { id: string; name: string };
  imageUrl: string | null;
  onlineDescription: string | null;
  measurementType: "COUNT" | "MASS" | "VOLUME" | "OTHER";
  isLoose: boolean;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: string;
  baseUnit: { id: string; code: string; name: string; symbol: string };
  defaultSaleUnit: { id: string; code: string; name: string; symbol: string };
  mrp: string;
  sellingPrice: string;
  hasPriceOverride: boolean;
  discountPct: number;
  maxOrderQty: string | null;
  availableBaseQty: string;
  availableSaleQty: string;
  stockStatus: PublicStockStatus;
  units: PublicProductUnitOption[];
  loosePresets: PublicLoosePreset[];
}

export interface ResolvedPublicStore {
  storeId: string;
  tenantId: string;
  dto: PublicStoreDto;
}

function parseHhMm(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function computeStoreOpenStatus(
  openingHoursJson: unknown,
  timezone: string,
  nowDate: Date = new Date(),
): boolean {
  if (!openingHoursJson || typeof openingHoursJson !== "object") {
    return true;
  }
  const obj = openingHoursJson as { open?: unknown; close?: unknown };
  const openMins = parseHhMm(obj.open);
  const closeMins = parseHhMm(obj.close);
  if (openMins === null || closeMins === null || openMins === closeMins) {
    return true;
  }

  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(nowDate);
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    const currentMins = (h % 24) * 60 + m;

    if (openMins < closeMins) {
      return currentMins >= openMins && currentMins <= closeMins;
    }
    return currentMins >= openMins || currentMins <= closeMins;
  } catch {
    return true;
  }
}

export async function resolvePublicStoreBySlug(
  rawSlug: string,
): Promise<ResolvedPublicStore | null> {
  const cleanSlug = rawSlug.trim().toLowerCase();
  if (!cleanSlug || cleanSlug.length > 80) {
    return null;
  }

  const store = await prisma.store.findUnique({
    where: { slug: cleanSlug },
    include: {
      business: {
        include: {
          featureEntitlements: {
            where: { featureKey: "online_store" },
            select: { enabled: true },
          },
          subscriptions: {
            orderBy: [{ createdAt: "desc" }],
            take: 1,
            select: { status: true },
          },
        },
      },
    },
  });

  if (!store || !store.isActive || !store.storefrontEnabled) {
    return null;
  }
  if (store.business.status !== "ACTIVE") {
    return null;
  }

  const subStatus = store.business.subscriptions[0]?.status;
  if (subStatus === "SUSPENDED" || subStatus === "CANCELLED") {
    return null;
  }

  const hasOnlineEntitlement = store.business.featureEntitlements.some((f) => f.enabled);
  if (!hasOnlineEntitlement) {
    return null;
  }

  const openingHours =
    store.openingHoursJson && typeof store.openingHoursJson === "object"
      ? (store.openingHoursJson as { open?: string; close?: string; note?: string })
      : null;

  return {
    storeId: store.id,
    tenantId: store.businessId,
    dto: {
      id: store.id,
      name: store.name,
      slug: store.slug,
      phone: store.phone,
      address: store.address,
      currency: store.currency,
      timezone: store.timezone,
      defaultLocale: store.defaultLocale,
      onlineOrderingEnabled: store.onlineOrderingEnabled,
      deliveryEnabled: store.deliveryEnabled,
      pickupEnabled: store.pickupEnabled,
      minOrderAmount: formatFixedMoney(roundMoney(store.minOrderAmount.toFixed(2))),
      deliveryFee: formatFixedMoney(roundMoney(store.deliveryFee.toFixed(2))),
      freeDeliveryAbove: store.freeDeliveryAbove
        ? formatFixedMoney(roundMoney(store.freeDeliveryAbove.toFixed(2)))
        : null,
      serviceablePincodes: store.serviceablePincodes,
      estimatedPrepMins: store.estimatedPrepMins,
      openingHoursJson: openingHours,
      isOpenNow: computeStoreOpenStatus(openingHours, store.timezone),
      logoUrl: store.logoUrl,
      bannerUrl: store.bannerUrl,
      description: store.description,
      themeAccentColor: store.themeAccentColor,
    },
  };
}

export async function getPublicStoreOverview(slug: string): Promise<{
  store: PublicStoreDto;
  categories: PublicCategoryDto[];
} | null> {
  const resolved = await resolvePublicStoreBySlug(slug);
  if (!resolved) {
    return null;
  }

  const categories = await withPublicStoreTx(resolved.storeId, async (tx) => {
    const rows = await tx.category.findMany({
      where: {
        storeId: resolved.storeId,
        isActive: true,
        products: {
          some: {
            storeId: resolved.storeId,
            isActive: true,
            onlineVisible: true,
          },
        },
      },
      orderBy: [{ name: "asc" }],
      select: {
        id: true,
        name: true,
        slug: true,
        _count: {
          select: {
            products: {
              where: {
                storeId: resolved.storeId,
                isActive: true,
                onlineVisible: true,
              },
            },
          },
        },
      },
    });

    return rows.map((cat) => ({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      productCount: cat._count.products,
    }));
  });

  return {
    store: resolved.dto,
    categories,
  };
}

export const PUBLIC_PRODUCT_SELECT = {
  id: true,
  name: true,
  brand: true,
  sku: true,
  imageUrl: true,
  onlineDescription: true,
  measurementType: true,
  isLoose: true,
  taxMode: true,
  gstRate: true,
  mrp: true,
  sellingPrice: true,
  onlinePriceOverride: true,
  maxOrderQty: true,
  minStockLevel: true,
  defaultSaleUnitId: true,
  category: { select: { id: true, name: true } },
  baseUnit: { select: { id: true, code: true, name: true, symbol: true } },
  defaultSaleUnit: { select: { id: true, code: true, name: true, symbol: true } },
  inventoryBalance: { select: { onHandQty: true, reservedQty: true } },
  productUnits: {
    include: {
      unit: { select: { id: true, code: true, name: true, symbol: true } },
    },
    orderBy: [{ factorToBase: "asc" }],
  },
} satisfies Prisma.ProductSelect;

type RawPublicProduct = {
  id: string;
  name: string;
  brand: string | null;
  sku: string;
  imageUrl: string | null;
  onlineDescription: string | null;
  measurementType: "COUNT" | "MASS" | "VOLUME" | "OTHER";
  isLoose: boolean;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: { toFixed: (d: number) => string };
  mrp: { toFixed: (d: number) => string };
  sellingPrice: { toFixed: (d: number) => string };
  onlinePriceOverride: { toFixed: (d: number) => string } | null;
  maxOrderQty: { toFixed: (d: number) => string } | null;
  minStockLevel: { toFixed: (d: number) => string };
  defaultSaleUnitId: string;
  category: { id: string; name: string };
  baseUnit: { id: string; code: string; name: string; symbol: string };
  defaultSaleUnit: { id: string; code: string; name: string; symbol: string };
  inventoryBalance: {
    onHandQty: { toFixed: (d: number) => string };
    reservedQty: { toFixed: (d: number) => string };
  } | null;
  productUnits: Array<{
    unitId: string;
    factorToBase: { toFixed: (d: number) => string };
    isDefaultSale: boolean;
    unitSellingPrice: { toFixed: (d: number) => string } | null;
    unitMrp: { toFixed: (d: number) => string } | null;
    unit: { id: string; code: string; name: string; symbol: string };
  }>;
};

export function mapPublicProductDto(row: RawPublicProduct): PublicProductDto {
  const defaultSaleUnitRow =
    row.productUnits.find((u) => u.unitId === row.defaultSaleUnitId || u.isDefaultSale) ??
    row.productUnits[0];
  const defaultSaleFactor = defaultSaleUnitRow
    ? roundConversionFactor(defaultSaleUnitRow.factorToBase.toFixed(6))
    : toDecimal(1);

  const effectiveSellingDec = roundMoney(
    (row.onlinePriceOverride ?? row.sellingPrice).toFixed(2),
  );
  const mrpDec = roundMoney(row.mrp.toFixed(2));
  const discountPct =
    mrpDec.greaterThan(effectiveSellingDec) && mrpDec.greaterThan(0)
      ? Math.round(mrpDec.minus(effectiveSellingDec).dividedBy(mrpDec).times(100).toNumber())
      : 0;

  const onHandDec = toDecimal(row.inventoryBalance?.onHandQty.toFixed(3) ?? "0");
  const reservedDec = toDecimal(row.inventoryBalance?.reservedQty.toFixed(3) ?? "0");
  const availableBaseDec = roundQty(
    onHandDec.minus(reservedDec).greaterThan(0) ? onHandDec.minus(reservedDec) : 0,
  );
  const availableSaleDec = defaultSaleFactor.greaterThan(0)
    ? roundQty(availableBaseDec.dividedBy(defaultSaleFactor))
    : availableBaseDec;

  const minStockDec = toDecimal(row.minStockLevel.toFixed(3));
  const stockStatus: PublicStockStatus = availableBaseDec.lessThanOrEqualTo(0)
    ? "OUT_OF_STOCK"
    : availableBaseDec.lessThanOrEqualTo(minStockDec)
      ? "LOW_STOCK"
      : "IN_STOCK";

  const units: PublicProductUnitOption[] = row.productUnits.map((u) => {
    const factor = roundConversionFactor(u.factorToBase.toFixed(6));
    const unitSelling =
      row.onlinePriceOverride === null && u.unitSellingPrice !== null
        ? roundMoney(u.unitSellingPrice.toFixed(2))
        : deriveEquivalentUnitPrice(effectiveSellingDec, defaultSaleFactor, factor);
    const unitMrp =
      u.unitMrp !== null
        ? roundMoney(u.unitMrp.toFixed(2))
        : deriveEquivalentUnitPrice(mrpDec, defaultSaleFactor, factor);

    return {
      unitId: u.unit.id,
      code: u.unit.code,
      name: u.unit.name,
      symbol: u.unit.symbol,
      factorToBase: factor.toFixed(6),
      isDefaultSale: u.unitId === row.defaultSaleUnitId || u.isDefaultSale,
      sellingPrice: formatFixedMoney(unitSelling),
      mrp: formatFixedMoney(unitMrp),
    };
  });

  const loosePresets: PublicLoosePreset[] = [];
  if (row.isLoose && (row.measurementType === "MASS" || row.measurementType === "VOLUME")) {
    const baseCode = row.baseUnit.code.toLowerCase();
    const isMass = row.measurementType === "MASS";
    const isSubUnitBase = isMass ? baseCode === "g" : baseCode === "ml";
    const presets = isMass
      ? [
          { label: "250 g", baseSmall: 250, large: "0.250" },
          { label: "500 g", baseSmall: 500, large: "0.500" },
          { label: "750 g", baseSmall: 750, large: "0.750" },
          { label: "1 kg", baseSmall: 1000, large: "1.000" },
        ]
      : [
          { label: "250 ml", baseSmall: 250, large: "0.250" },
          { label: "500 ml", baseSmall: 500, large: "0.500" },
          { label: "750 ml", baseSmall: 750, large: "0.750" },
          { label: "1 L", baseSmall: 1000, large: "1.000" },
        ];

    for (const preset of presets) {
      const qtyBaseDec = toDecimal(isSubUnitBase ? preset.baseSmall : preset.large);
      const unitQtyInSaleDec = roundQty(qtyBaseDec.dividedBy(defaultSaleFactor));
      const presetPrice = roundMoney(effectiveSellingDec.times(unitQtyInSaleDec));
      loosePresets.push({
        label: preset.label,
        unitId: row.defaultSaleUnit.id,
        unitQty: formatFixedQty(unitQtyInSaleDec),
        qtyBase: formatFixedQty(qtyBaseDec),
        displayQty: isSubUnitBase ? String(preset.baseSmall) : preset.large,
        unitSymbol: row.baseUnit.symbol,
        price: formatFixedMoney(presetPrice),
        inStock: availableBaseDec.greaterThanOrEqualTo(qtyBaseDec),
      });
    }
  }

  return {
    id: row.id,
    name: row.name,
    brand: row.brand,
    sku: row.sku,
    category: row.category,
    imageUrl: row.imageUrl,
    onlineDescription: row.onlineDescription,
    measurementType: row.measurementType,
    isLoose: row.isLoose,
    taxMode: row.taxMode,
    gstRate: row.gstRate.toFixed(2),
    baseUnit: row.baseUnit,
    defaultSaleUnit: row.defaultSaleUnit,
    mrp: formatFixedMoney(mrpDec),
    sellingPrice: formatFixedMoney(effectiveSellingDec),
    hasPriceOverride: row.onlinePriceOverride !== null,
    discountPct,
    maxOrderQty: row.maxOrderQty ? formatFixedQty(roundQty(row.maxOrderQty.toFixed(3))) : null,
    availableBaseQty: formatFixedQty(availableBaseDec),
    availableSaleQty: formatFixedQty(availableSaleDec),
    stockStatus,
    units,
    loosePresets,
  };
}

export async function listPublicStoreProducts(
  slug: string,
  rawQuery: PublicProductsQuery,
): Promise<{
  store: PublicStoreDto;
  items: PublicProductDto[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}> {
  const resolved = await resolvePublicStoreBySlug(slug);
  if (!resolved) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  const search = rawQuery.q?.trim();
  const where = {
    storeId: resolved.storeId,
    isActive: true,
    onlineVisible: true,
    ...(rawQuery.categoryId ? { categoryId: rawQuery.categoryId } : {}),
    ...(rawQuery.looseOnly ? { isLoose: true } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { brand: { contains: search, mode: "insensitive" as const } },
            { searchAliases: { contains: search, mode: "insensitive" as const } },
            { sku: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  return withPublicStoreTx(resolved.storeId, async (tx) => {
    const [total, rows] = await Promise.all([
      tx.product.count({ where }),
      tx.product.findMany({
        where,
        select: PUBLIC_PRODUCT_SELECT,
        orderBy: [{ name: "asc" }],
        skip: (rawQuery.page - 1) * rawQuery.pageSize,
        take: rawQuery.pageSize,
      }),
    ]);

    let items = rows.map(mapPublicProductDto);
    if (rawQuery.inStockOnly) {
      items = items.filter((item) => item.stockStatus !== "OUT_OF_STOCK");
    }

    return {
      store: resolved.dto,
      items,
      meta: {
        page: rawQuery.page,
        pageSize: rawQuery.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / rawQuery.pageSize)),
      },
    };
  });
}

const uuidSchema = z.string().uuid();

export async function getPublicStoreProductDetail(
  slug: string,
  productId: string,
): Promise<{
  store: PublicStoreDto;
  product: PublicProductDto;
} | null> {
  const parsedId = uuidSchema.safeParse(productId);
  if (!parsedId.success) {
    throw validationError("Invalid product ID");
  }

  const resolved = await resolvePublicStoreBySlug(slug);
  if (!resolved) {
    return null;
  }

  const row = await withPublicStoreTx(resolved.storeId, (tx) =>
    tx.product.findFirst({
      where: {
        id: parsedId.data,
        storeId: resolved.storeId,
        isActive: true,
        onlineVisible: true,
      },
      select: PUBLIC_PRODUCT_SELECT,
    }),
  );

  if (!row) {
    return null;
  }

  return {
    store: resolved.dto,
    product: mapPublicProductDto(row),
  };
}
