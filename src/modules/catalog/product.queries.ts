import type { ListProductsQuery } from "@/modules/catalog/product.schema";
import { prisma } from "@/shared/db/prisma";
import { notFoundError } from "@/shared/errors/domain-error";

export interface ProductUnitDto {
  id: string;
  unitId: string;
  code: string;
  name: string;
  symbol: string;
  factorToBase: string;
  isBase: boolean;
  isDefaultPurchase: boolean;
  isDefaultSale: boolean;
  unitBarcode: string | null;
  unitMrp: string | null;
  unitSellingPrice: string | null;
}

export interface ProductDto {
  id: string;
  name: string;
  brand: string | null;
  searchAliases: string | null;
  sku: string;
  barcode: string | null;
  hsnCode: string | null;
  preferredSupplierId?: string | null;
  category: { id: string; name: string };
  baseUnit: { id: string; code: string; name: string; symbol: string };
  defaultPurchaseUnit: { id: string; code: string; name: string; symbol: string };
  defaultSaleUnit: { id: string; code: string; name: string; symbol: string };
  purchasePrice?: string;
  mrp: string;
  sellingPrice: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: string;
  minStockLevel: string;
  measurementType: "COUNT" | "MASS" | "VOLUME" | "OTHER";
  isLoose: boolean;
  allowMixedDomainConversion: boolean;
  trackBatches: boolean;
  trackExpiry: boolean;
  imageUrl: string | null;
  onlineVisible: boolean;
  onlineDescription: string | null;
  maxOrderQty: string | null;
  onlinePriceOverride: string | null;
  isActive: boolean;
  isBaseUnitLocked: boolean;
  matchedUnitId?: string;
  units: ProductUnitDto[];
  createdAt: string;
  updatedAt: string;
}

interface RawProductRecord {
  id: string;
  name: string;
  brand: string | null;
  searchAliases: string | null;
  sku: string;
  barcode: string | null;
  hsnCode: string | null;
  preferredSupplierId?: string | null;
  category: { id: string; name: string };
  baseUnit: { id: string; code: string; name: string; symbol: string };
  defaultPurchaseUnit: { id: string; code: string; name: string; symbol: string };
  defaultSaleUnit: { id: string; code: string; name: string; symbol: string };
  purchasePrice: { toFixed: (d: number) => string };
  mrp: { toFixed: (d: number) => string };
  sellingPrice: { toFixed: (d: number) => string };
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: { toFixed: (d: number) => string };
  minStockLevel: { toFixed: (d: number) => string };
  measurementType: "COUNT" | "MASS" | "VOLUME" | "OTHER";
  isLoose: boolean;
  allowMixedDomainConversion: boolean;
  trackBatches: boolean;
  trackExpiry: boolean;
  imageUrl: string | null;
  onlineVisible: boolean;
  onlineDescription: string | null;
  maxOrderQty: { toFixed: (d: number) => string } | null;
  onlinePriceOverride: { toFixed: (d: number) => string } | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  productUnits: Array<{
    id: string;
    unitId: string;
    factorToBase: { toFixed: (d: number) => string };
    isBase: boolean;
    isDefaultPurchase: boolean;
    isDefaultSale: boolean;
    unitBarcode: string | null;
    unitMrp: { toFixed: (d: number) => string } | null;
    unitSellingPrice: { toFixed: (d: number) => string } | null;
    unit: { id: string; code: string; name: string; symbol: string };
  }>;
  _count?: { stockMovements: number };
}

export function mapProductDto(
  row: RawProductRecord,
  options: { canViewCost: boolean; isBaseUnitLocked?: boolean; matchedUnitId?: string },
): ProductDto {
  const baseUnitLocked =
    options.isBaseUnitLocked ?? (row._count ? row._count.stockMovements > 0 : false);
  const base: ProductDto = {
    id: row.id,
    name: row.name,
    brand: row.brand,
    searchAliases: row.searchAliases,
    sku: row.sku,
    barcode: row.barcode,
    hsnCode: row.hsnCode,
    preferredSupplierId: row.preferredSupplierId ?? null,
    category: row.category,
    baseUnit: row.baseUnit,
    defaultPurchaseUnit: row.defaultPurchaseUnit,
    defaultSaleUnit: row.defaultSaleUnit,
    ...(options.canViewCost ? { purchasePrice: row.purchasePrice.toFixed(2) } : {}),
    mrp: row.mrp.toFixed(2),
    sellingPrice: row.sellingPrice.toFixed(2),
    taxMode: row.taxMode,
    gstRate: row.gstRate.toFixed(2),
    minStockLevel: row.minStockLevel.toFixed(3),
    measurementType: row.measurementType,
    isLoose: row.isLoose,
    allowMixedDomainConversion: row.allowMixedDomainConversion,
    trackBatches: row.trackBatches,
    trackExpiry: row.trackExpiry,
    imageUrl: row.imageUrl,
    onlineVisible: row.onlineVisible,
    onlineDescription: row.onlineDescription,
    maxOrderQty: row.maxOrderQty ? row.maxOrderQty.toFixed(3) : null,
    onlinePriceOverride: row.onlinePriceOverride ? row.onlinePriceOverride.toFixed(2) : null,
    isActive: row.isActive,
    isBaseUnitLocked: baseUnitLocked,
    ...(options.matchedUnitId ? { matchedUnitId: options.matchedUnitId } : {}),
    units: row.productUnits.map((u) => ({
      id: u.id,
      unitId: u.unitId,
      code: u.unit.code,
      name: u.unit.name,
      symbol: u.unit.symbol,
      factorToBase: u.factorToBase.toFixed(6),
      isBase: u.isBase,
      isDefaultPurchase: u.isDefaultPurchase,
      isDefaultSale: u.isDefaultSale,
      unitBarcode: u.unitBarcode,
      unitMrp: u.unitMrp ? u.unitMrp.toFixed(2) : null,
      unitSellingPrice: u.unitSellingPrice ? u.unitSellingPrice.toFixed(2) : null,
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
  return base;
}

const PRODUCT_SELECT_INCLUDE = {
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
  _count: { select: { stockMovements: true } },
};

export async function listProducts(
  storeId: string,
  query: ListProductsQuery,
  canViewCost: boolean,
): Promise<{
  items: ProductDto[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}> {
  const search = query.search?.trim();
  const where = {
    storeId,
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.isActive === "all" ? {} : { isActive: query.isActive === "true" }),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { brand: { contains: search, mode: "insensitive" as const } },
            { searchAliases: { contains: search, mode: "insensitive" as const } },
            { sku: { contains: search, mode: "insensitive" as const } },
            { barcode: { contains: search, mode: "insensitive" as const } },
            {
              productUnits: {
                some: { unitBarcode: { contains: search, mode: "insensitive" as const } },
              },
            },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      include: PRODUCT_SELECT_INCLUDE,
      orderBy: [{ name: "asc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));

  return {
    items: rows.map((row) => mapProductDto(row, { canViewCost })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages,
    },
  };
}

export async function getProductById(
  storeId: string,
  productId: string,
  canViewCost: boolean,
): Promise<ProductDto> {
  const row = await prisma.product.findFirst({
    where: { id: productId, storeId },
    include: PRODUCT_SELECT_INCLUDE,
  });

  if (!row) {
    throw notFoundError("Product not found");
  }

  return mapProductDto(row, { canViewCost });
}

export async function lookupProductsForPos(
  storeId: string,
  rawQuery: string,
  canViewCost: boolean,
): Promise<{ exactMatch: boolean; items: ProductDto[] }> {
  const q = rawQuery.trim();
  if (!q) {
    return { exactMatch: false, items: [] };
  }

  // 1. Priority exact barcode or SKU match
  const exactProduct = await prisma.product.findFirst({
    where: {
      storeId,
      isActive: true,
      OR: [
        { barcode: q },
        { sku: q.toUpperCase() },
      ],
    },
    include: PRODUCT_SELECT_INCLUDE,
  });

  if (exactProduct) {
    return {
      exactMatch: true,
      items: [
        mapProductDto(exactProduct, {
          canViewCost,
          matchedUnitId: exactProduct.defaultSaleUnitId,
        }),
      ],
    };
  }

  // 2. Priority exact unit-level barcode match (e.g. Carton barcode vs Packet barcode)
  const exactUnit = await prisma.productUnit.findFirst({
    where: {
      storeId,
      unitBarcode: q,
      product: { isActive: true },
    },
    include: {
      product: { include: PRODUCT_SELECT_INCLUDE },
    },
  });

  if (exactUnit) {
    return {
      exactMatch: true,
      items: [
        mapProductDto(exactUnit.product, {
          canViewCost,
          matchedUnitId: exactUnit.unitId,
        }),
      ],
    };
  }

  // 3. Fuzzy / prefix search top 15 active products
  const matches = await prisma.product.findMany({
    where: {
      storeId,
      isActive: true,
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { brand: { contains: q, mode: "insensitive" } },
        { searchAliases: { contains: q, mode: "insensitive" } },
        { sku: { contains: q, mode: "insensitive" } },
      ],
    },
    include: PRODUCT_SELECT_INCLUDE,
    orderBy: [{ name: "asc" }],
    take: 15,
  });

  return {
    exactMatch: false,
    items: matches.map((row) => mapProductDto(row, { canViewCost })),
  };
}
