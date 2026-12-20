import {
  mapPublicProductDto,
  PUBLIC_PRODUCT_SELECT,
  resolvePublicStoreBySlug,
  type PublicProductDto,
} from "@/modules/online-store/storefront.queries";
import { withPublicStoreTx, withTenantTx, type TenantDbScope } from "@/shared/db/tenant-tx";
import { loadStoreRecommendationSettings } from "./config";
import { filterEligibleRecommendations } from "./recommendation-filter";
import type {
  ProductEligibilityInfo,
  RecommendationSectionDto,
  ScoredRecommendationCandidate,
} from "./types";

export const POPULARITY_ALGORITHM = "popularity_30d_v1";
export const TRENDING_ALGORITHM = "trending_7d_v1";
export const COLD_START_ALGORITHM = "cold_start_catalog_v1";

export interface PopularityRawBucket {
  productId: string;
  categoryId: string;
  completedOrderCount: number;
  uniqueCustomerCount: number;
  totalUnitsSold: number;
  recent7dOrders: number;
  prior21dOrders: number;
  weightedRevenue: number;
}

export interface ComputedPopularityRow {
  productId: string;
  completedOrderCount: number;
  uniqueCustomerCount: number;
  totalUnitsSold: number;
  recent7dOrders: number;
  prior21dWeeklyAvg: number;
  weightedRevenue: number;
  bestSellerScore: number;
  trendingScore: number;
  categoryRank: number;
  storeRank: number;
}

function sigmoid(x: number): number {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}

/**
 * Pure deterministic scoring & ranking for store-level best sellers and trending velocity.
 * Enforces `recent7dOrders >= 2` so a single stray sale is never labeled "Trending".
 */
export function scorePopularityBuckets(buckets: PopularityRawBucket[]): ComputedPopularityRow[] {
  if (buckets.length === 0) return [];

  const maxOrders = Math.max(...buckets.map((b) => b.completedOrderCount), 1);
  const maxCustomers = Math.max(...buckets.map((b) => b.uniqueCustomerCount), 1);
  const maxUnits = Math.max(...buckets.map((b) => b.totalUnitsSold), 1);
  const maxRevenue = Math.max(...buckets.map((b) => b.weightedRevenue), 1);

  const scored = buckets.map((b) => {
    const prior21dWeeklyAvg = b.prior21dOrders / 3;
    const bestSellerScore =
      0.40 * (b.completedOrderCount / maxOrders) +
      0.30 * (b.uniqueCustomerCount / maxCustomers) +
      0.20 * (b.totalUnitsSold / maxUnits) +
      0.10 * (b.weightedRevenue / maxRevenue);

    const trendingScore =
      b.recent7dOrders >= 2
        ? sigmoid((b.recent7dOrders - prior21dWeeklyAvg) / Math.sqrt(prior21dWeeklyAvg + 1))
        : 0;

    return {
      productId: b.productId,
      categoryId: b.categoryId,
      completedOrderCount: b.completedOrderCount,
      uniqueCustomerCount: b.uniqueCustomerCount,
      totalUnitsSold: Number(b.totalUnitsSold.toFixed(3)),
      recent7dOrders: b.recent7dOrders,
      prior21dWeeklyAvg: Number(prior21dWeeklyAvg.toFixed(3)),
      weightedRevenue: Number(b.weightedRevenue.toFixed(2)),
      bestSellerScore: Number(Math.min(1, Math.max(0, bestSellerScore)).toFixed(4)),
      trendingScore: Number(Math.min(1, Math.max(0, trendingScore)).toFixed(4)),
      categoryRank: 0,
      storeRank: 0,
    };
  });

  // Store-wide rank
  scored.sort(
    (a, b) =>
      b.bestSellerScore - a.bestSellerScore ||
      b.completedOrderCount - a.completedOrderCount ||
      a.productId.localeCompare(b.productId),
  );
  scored.forEach((row, idx) => {
    row.storeRank = idx + 1;
  });

  // Category-level dense rank
  const byCategory = new Map<string, typeof scored>();
  for (const row of scored) {
    const list = byCategory.get(row.categoryId) ?? [];
    list.push(row);
    byCategory.set(row.categoryId, list);
  }
  for (const rows of byCategory.values()) {
    rows.forEach((row, idx) => {
      row.categoryRank = idx + 1;
    });
  }

  return scored.map((r) => ({
    productId: r.productId,
    completedOrderCount: r.completedOrderCount,
    uniqueCustomerCount: r.uniqueCustomerCount,
    totalUnitsSold: r.totalUnitsSold,
    recent7dOrders: r.recent7dOrders,
    prior21dWeeklyAvg: r.prior21dWeeklyAvg,
    weightedRevenue: r.weightedRevenue,
    bestSellerScore: r.bestSellerScore,
    trendingScore: r.trendingScore,
    categoryRank: r.categoryRank,
    storeRank: r.storeRank,
  }));
}

/**
 * Recomputes `ProductPopularity` for a single tenant/store strictly from completed POS `Sale`
 * records plus standalone delivered `OnlineOrder` records (`saleId IS NULL` to avoid double-counting).
 */
export async function computeAndCachePopularityForStore(
  scope: TenantDbScope & { storeId: string },
  options?: { windowDays?: number; now?: Date },
): Promise<{
  storeId: string;
  windowDays: number;
  basketsAnalyzed: number;
  productsRanked: number;
}> {
  const windowDays = Math.min(365, Math.max(7, options?.windowDays ?? 30));
  const now = options?.now ?? new Date();
  const windowStart = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const twentyEightDaysAgo = new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000);

  return withTenantTx(scope, async (tx) => {
    const [sales, unlinkedOnlineOrders, products] = await Promise.all([
      tx.sale.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
          saleDate: { gte: windowStart, lte: now },
        },
        select: {
          id: true,
          customerId: true,
          saleDate: true,
          onlineOrder: { select: { customerAccountId: true } },
          items: {
            select: {
              productId: true,
              baseQty: true,
              returnedBaseQty: true,
              conversionFactor: true,
              lineTotal: true,
            },
          },
        },
      }),
      tx.onlineOrder.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          orderStatus: "DELIVERED",
          saleId: null,
          deliveredAt: { gte: windowStart, lte: now },
        },
        select: {
          id: true,
          customerAccountId: true,
          deliveredAt: true,
          items: {
            select: {
              productId: true,
              actualUnitQty: true,
              lineTotal: true,
              status: true,
            },
          },
        },
      }),
      tx.product.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
        },
        select: { id: true, categoryId: true },
      }),
    ]);

    const categoryByProduct = new Map<string, string>();
    for (const p of products) {
      categoryByProduct.set(p.id, p.categoryId);
    }

    type Acc = {
      categoryId: string;
      orderIds: Set<string>;
      customerKeys: Set<string>;
      unitsSold: number;
      recent7dOrderIds: Set<string>;
      prior21dOrderIds: Set<string>;
      revenue: number;
    };

    const accByProduct = new Map<string, Acc>();
    const ensureAcc = (productId: string): Acc | null => {
      const categoryId = categoryByProduct.get(productId);
      if (!categoryId) return null;
      let acc = accByProduct.get(productId);
      if (!acc) {
        acc = {
          categoryId,
          orderIds: new Set(),
          customerKeys: new Set(),
          unitsSold: 0,
          recent7dOrderIds: new Set(),
          prior21dOrderIds: new Set(),
          revenue: 0,
        };
        accByProduct.set(productId, acc);
      }
      return acc;
    };

    // 1. Completed POS sales (including delivered online orders linked via Sale.onlineOrder)
    for (const sale of sales) {
      const basketKey = `sale:${sale.id}`;
      const customerKey = sale.onlineOrder?.customerAccountId
        ? `acct:${sale.onlineOrder.customerAccountId}`
        : sale.customerId
          ? `pos:${sale.customerId}`
          : `walkin:${sale.id}`;
      const isRecent7d = sale.saleDate >= sevenDaysAgo;
      const isPrior21d = sale.saleDate >= twentyEightDaysAgo && sale.saleDate < sevenDaysAgo;

      for (const item of sale.items) {
        const netBaseQty = Math.max(
          0,
          Number(item.baseQty.toString()) - Number(item.returnedBaseQty.toString()),
        );
        if (netBaseQty <= 0) continue;
        const acc = ensureAcc(item.productId);
        if (!acc) continue;

        const factor = Math.max(0.000001, Number(item.conversionFactor.toString()));
        const netUnits = netBaseQty / factor;
        const ratio = Number(item.baseQty.toString()) > 0
          ? netBaseQty / Number(item.baseQty.toString())
          : 0;

        acc.orderIds.add(basketKey);
        acc.customerKeys.add(customerKey);
        acc.unitsSold += netUnits;
        acc.revenue += Number(item.lineTotal.toString()) * ratio;
        if (isRecent7d) acc.recent7dOrderIds.add(basketKey);
        if (isPrior21d) acc.prior21dOrderIds.add(basketKey);
      }
    }

    // 2. Standalone delivered online orders with no linked Sale row
    for (const order of unlinkedOnlineOrders) {
      if (!order.deliveredAt) continue;
      const basketKey = `onl:${order.id}`;
      const customerKey = `acct:${order.customerAccountId}`;
      const isRecent7d = order.deliveredAt >= sevenDaysAgo;
      const isPrior21d = order.deliveredAt >= twentyEightDaysAgo && order.deliveredAt < sevenDaysAgo;

      for (const item of order.items) {
        if (item.status === "OUT_OF_STOCK" || item.status === "CANCELLED") continue;
        const qty = Number(item.actualUnitQty.toString());
        if (qty <= 0) continue;
        const acc = ensureAcc(item.productId);
        if (!acc) continue;

        acc.orderIds.add(basketKey);
        acc.customerKeys.add(customerKey);
        acc.unitsSold += qty;
        acc.revenue += Number(item.lineTotal.toString());
        if (isRecent7d) acc.recent7dOrderIds.add(basketKey);
        if (isPrior21d) acc.prior21dOrderIds.add(basketKey);
      }
    }

    const buckets: PopularityRawBucket[] = [];
    for (const [productId, acc] of accByProduct.entries()) {
      if (acc.orderIds.size === 0) continue;
      buckets.push({
        productId,
        categoryId: acc.categoryId,
        completedOrderCount: acc.orderIds.size,
        uniqueCustomerCount: acc.customerKeys.size,
        totalUnitsSold: acc.unitsSold,
        recent7dOrders: acc.recent7dOrderIds.size,
        prior21dOrders: acc.prior21dOrderIds.size,
        weightedRevenue: acc.revenue,
      });
    }

    const computed = scorePopularityBuckets(buckets);

    await tx.productPopularity.deleteMany({
      where: {
        tenantId: scope.tenantId,
        storeId: scope.storeId,
        windowDays,
      },
    });

    if (computed.length > 0) {
      await tx.productPopularity.createMany({
        data: computed.map((row) => ({
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          productId: row.productId,
          windowDays,
          completedOrderCount: row.completedOrderCount,
          uniqueCustomerCount: row.uniqueCustomerCount,
          totalUnitsSold: row.totalUnitsSold,
          recent7dOrders: row.recent7dOrders,
          prior21dWeeklyAvg: row.prior21dWeeklyAvg,
          weightedRevenue: row.weightedRevenue,
          bestSellerScore: row.bestSellerScore,
          trendingScore: row.trendingScore,
          categoryRank: row.categoryRank,
          storeRank: row.storeRank,
          computedAt: now,
        })),
      });
    }

    return {
      storeId: scope.storeId,
      windowDays,
      basketsAnalyzed: sales.length + unlinkedOnlineOrders.length,
      productsRanked: computed.length,
    };
  });
}

/**
 * Fetches live stock-filtered `POPULAR_IN_STORE` recommendations strictly isolated to the store.
 * Falls back honestly to `"Store Picks"` (`fallbackUsed: true`) on cold-start stores with 0 sales.
 */
export async function getPopularProductsForStorefront(params: {
  slug: string;
  categoryId?: string;
  mode?: "bestsellers" | "trending";
  limit?: number;
  excludeProductIds?: string[];
  diversifyCategories?: boolean;
}): Promise<RecommendationSectionDto> {
  const resolved = await resolvePublicStoreBySlug(params.slug);
  if (!resolved) {
    return {
      type: "POPULAR_IN_STORE",
      algorithm: POPULARITY_ALGORITHM,
      fallbackUsed: true,
      label: "Popular in This Store",
      items: [],
    };
  }

  const limit = Math.min(24, Math.max(1, params.limit ?? 8));
  const mode = params.mode ?? "bestsellers";

  return withPublicStoreTx(resolved.storeId, async (tx) => {
    const now = new Date();
    const [config, popRows, rules] = await Promise.all([
      loadStoreRecommendationSettings(tx, resolved.storeId),
      tx.productPopularity.findMany({
        where: {
          storeId: resolved.storeId,
          windowDays: 30,
          ...(mode === "trending" ? { trendingScore: { gt: 0 }, recent7dOrders: { gte: 2 } } : {}),
        },
        orderBy:
          mode === "trending"
            ? [{ trendingScore: "desc" }, { recent7dOrders: "desc" }]
            : [{ bestSellerScore: "desc" }, { completedOrderCount: "desc" }],
        take: limit * 4,
      }),
      tx.merchantRecommendationRule.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          OR: [
            { recommendationType: null },
            { recommendationType: "POPULAR_IN_STORE" },
          ],
        },
        select: {
          id: true,
          recommendationType: true,
          action: true,
          sourceProductId: true,
          targetProductId: true,
          priority: true,
          isActive: true,
          startsAt: true,
          endsAt: true,
        },
      }),
    ]);

    if (!config.enabledTypes.includes("POPULAR_IN_STORE")) {
      return {
        type: "POPULAR_IN_STORE",
        algorithm: POPULARITY_ALGORITHM,
        fallbackUsed: false,
        label: "Popular in This Store",
        items: [],
      };
    }

    let fallbackUsed = false;
    let algorithm = mode === "trending" ? TRENDING_ALGORITHM : POPULARITY_ALGORITHM;
    let label = mode === "trending" ? "Trending Now" : "Popular in This Store";
    let candidates: ScoredRecommendationCandidate[] = [];

    if (popRows.length > 0) {
      candidates = popRows.map((row) => ({
        productId: row.productId,
        score:
          mode === "trending"
            ? Number(row.trendingScore.toString())
            : Number(row.bestSellerScore.toString()),
        algorithm,
        reasonCode: mode === "trending" && row.recent7dOrders >= 2 ? "TRENDING" : "BEST_SELLER",
        reasonLabel:
          mode === "trending" && row.recent7dOrders >= 2 ? "Trending this week" : "Best seller",
        categoryId: "",
        brand: null,
      }));
    } else {
      // Honest cold-start fallback (never claims "Best Seller" or "Trending" with 0 sales!)
      fallbackUsed = true;
      algorithm = COLD_START_ALGORITHM;
      label = "Store Picks";
      const catalogRows = await tx.product.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          onlineVisible: true,
          ...(params.categoryId ? { categoryId: params.categoryId } : {}),
        },
        select: {
          id: true,
          categoryId: true,
          brand: true,
          mrp: true,
          sellingPrice: true,
          onlinePriceOverride: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }],
        take: limit * 4,
      });

      candidates = catalogRows.map((row, idx) => {
        const mrp = Number(row.mrp.toString());
        const sell = Number((row.onlinePriceOverride ?? row.sellingPrice).toString());
        const discountBoost = mrp > sell && mrp > 0 ? (mrp - sell) / mrp : 0;
        return {
          productId: row.id,
          score: Number((0.5 + discountBoost * 0.4 - idx * 0.001).toFixed(4)),
          algorithm: COLD_START_ALGORITHM,
          reasonCode: "COLD_START_PICK",
          reasonLabel: "Available in store",
          categoryId: row.categoryId,
          brand: row.brand,
        };
      });
    }

    const candidateIds = new Set<string>([
      ...candidates.map((c) => c.productId),
      ...rules.filter((r) => r.action === "PIN").map((r) => r.targetProductId),
    ]);

    if (candidateIds.size === 0) {
      return {
        type: "POPULAR_IN_STORE",
        algorithm,
        fallbackUsed: true,
        label,
        items: [],
      };
    }

    const productRows = await tx.product.findMany({
      where: {
        id: { in: Array.from(candidateIds) },
        storeId: resolved.storeId,
        isActive: true,
        onlineVisible: true,
        ...(params.categoryId ? { categoryId: params.categoryId } : {}),
      },
      select: PUBLIC_PRODUCT_SELECT,
    });

    const dtoById = new Map<string, PublicProductDto>();
    const eligibilityById = new Map<string, ProductEligibilityInfo>();
    for (const row of productRows) {
      dtoById.set(row.id, mapPublicProductDto(row));
      const onHand = Number(row.inventoryBalance?.onHandQty.toFixed(3) ?? "0");
      const reserved = Number(row.inventoryBalance?.reservedQty.toFixed(3) ?? "0");
      eligibilityById.set(row.id, {
        id: row.id,
        tenantId: resolved.tenantId,
        storeId: resolved.storeId,
        categoryId: row.category.id,
        brand: row.brand,
        isActive: true,
        onlineVisible: true,
        availableBaseQty: Math.max(0, onHand - reserved),
      });
    }

    const filtered = filterEligibleRecommendations({
      tenantId: resolved.tenantId,
      storeId: resolved.storeId,
      recommendationType: "POPULAR_IN_STORE",
      candidates: candidates.map((c) => ({
        ...c,
        categoryId: eligibilityById.get(c.productId)?.categoryId ?? c.categoryId,
        brand: eligibilityById.get(c.productId)?.brand ?? c.brand,
      })),
      eligibilityById,
      rules,
      excludeProductIds: params.excludeProductIds,
      maxPerCategory: params.diversifyCategories !== false && !params.categoryId ? 2 : undefined,
      limit,
      now,
    });

    return {
      type: "POPULAR_IN_STORE",
      algorithm,
      fallbackUsed,
      label,
      items: filtered
        .map((c, idx) => {
          const product = dtoById.get(c.productId);
          if (!product) return null;
          return {
            product,
            position: idx + 1,
            score: c.score,
            algorithm: c.algorithm,
            reasonCode: c.reasonCode,
            reasonLabel: c.reasonLabel,
            ...(c.metrics ? { metrics: c.metrics } : {}),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
    };
  });
}
