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

export const MARKET_BASKET_ALGORITHM = "market_basket_v1";
export const CURATED_COMPLEMENT_ALGORITHM = "merchant_complementary_v1";

export interface CoPurchaseThresholds {
  minPairCount: number;
  minSupport: number;
  minConfidence: number;
  minLift: number;
  maxPairsPerSource?: number;
}

export interface ComputedCoPurchaseRule {
  sourceProductId: string;
  targetProductId: string;
  pairCount: number;
  sourceOrderCount: number;
  targetOrderCount: number;
  totalBaskets: number;
  support: number;
  confidence: number;
  lift: number;
  compositeScore: number;
}

/**
 * Pure deterministic Market Basket Analysis (support, confidence, lift, compositeScore).
 * Filters unreliable pairs below configurable thresholds so small datasets stay honest.
 */
export function computeCoPurchaseRules(
  baskets: ReadonlyArray<ReadonlyArray<string>>,
  thresholds: CoPurchaseThresholds,
): ComputedCoPurchaseRule[] {
  const uniqueBaskets = baskets.map((b) => Array.from(new Set(b)).filter(Boolean));
  const totalBaskets = uniqueBaskets.length;
  if (totalBaskets === 0) return [];

  const itemCounts = new Map<string, number>();
  const pairCounts = new Map<string, number>();

  for (const basket of uniqueBaskets) {
    for (const itemId of basket) {
      itemCounts.set(itemId, (itemCounts.get(itemId) ?? 0) + 1);
    }
    if (basket.length < 2) continue;

    // Sort so unordered pair key is canonical (a < b)
    const sorted = [...basket].sort();
    for (let i = 0; i < sorted.length; i += 1) {
      const a = sorted[i]!;
      for (let j = i + 1; j < sorted.length; j += 1) {
        const b = sorted[j]!;
        const key = `${a}::${b}`;
        pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
      }
    }
  }

  const maxPerSource = thresholds.maxPairsPerSource ?? 20;
  const rulesBySource = new Map<string, ComputedCoPurchaseRule[]>();

  const maybeAddDirectedRule = (
    sourceId: string,
    targetId: string,
    pairCount: number,
  ) => {
    if (sourceId === targetId) return;
    if (pairCount < thresholds.minPairCount) return;

    const sourceOrderCount = itemCounts.get(sourceId) ?? 0;
    const targetOrderCount = itemCounts.get(targetId) ?? 0;
    if (sourceOrderCount === 0 || targetOrderCount === 0) return;

    const support = pairCount / totalBaskets;
    const confidence = pairCount / sourceOrderCount;
    const lift = (pairCount * totalBaskets) / (sourceOrderCount * targetOrderCount);

    if (
      support + 1e-12 < thresholds.minSupport ||
      confidence + 1e-12 < thresholds.minConfidence ||
      lift + 1e-12 < thresholds.minLift
    ) {
      return;
    }

    const compositeScore =
      0.45 * Math.min(1, Math.max(0, (lift - 1) / 3)) +
      0.35 * confidence +
      0.20 * Math.min(1, pairCount / 10);

    const list = rulesBySource.get(sourceId) ?? [];
    list.push({
      sourceProductId: sourceId,
      targetProductId: targetId,
      pairCount,
      sourceOrderCount,
      targetOrderCount,
      totalBaskets,
      support: Number(support.toFixed(6)),
      confidence: Number(confidence.toFixed(6)),
      lift: Number(lift.toFixed(4)),
      compositeScore: Number(Math.min(1, Math.max(0, compositeScore)).toFixed(4)),
    });
    rulesBySource.set(sourceId, list);
  };

  for (const [key, count] of pairCounts.entries()) {
    const [a, b] = key.split("::");
    if (!a || !b) continue;
    maybeAddDirectedRule(a, b, count);
    maybeAddDirectedRule(b, a, count);
  }

  const output: ComputedCoPurchaseRule[] = [];
  for (const list of rulesBySource.values()) {
    list.sort(
      (x, y) =>
        y.compositeScore - x.compositeScore ||
        y.pairCount - x.pairCount ||
        x.targetProductId.localeCompare(y.targetProductId),
    );
    output.push(...list.slice(0, maxPerSource));
  }
  return output;
}

/**
 * Multi-anchor basket aggregation (`bread + butter -> jam`):
 * `BasketScore(b) = max_i S(c_i -> b) + 0.15 * sum_{j != argmax} S(c_j -> b)`
 */
export function scoreBasketComplements(
  cartProductIds: ReadonlyArray<string>,
  rules: ReadonlyArray<{
    sourceProductId: string;
    targetProductId: string;
    compositeScore: number;
    pairCount?: number;
    support?: number;
    confidence?: number;
    lift?: number;
  }>,
): Array<{
  productId: string;
  score: number;
  bestPairCount?: number;
  bestSupport?: number;
  bestConfidence?: number;
  bestLift?: number;
  matchedAnchorCount: number;
}> {
  const cartSet = new Set(cartProductIds);
  if (cartSet.size === 0 || rules.length === 0) return [];

  const grouped = new Map<
    string,
    Array<{
      compositeScore: number;
      pairCount?: number;
      support?: number;
      confidence?: number;
      lift?: number;
    }>
  >();

  for (const r of rules) {
    if (!cartSet.has(r.sourceProductId)) continue;
    if (cartSet.has(r.targetProductId)) continue; // never recommend items already in cart
    const list = grouped.get(r.targetProductId) ?? [];
    list.push({
      compositeScore: r.compositeScore,
      pairCount: r.pairCount,
      support: r.support,
      confidence: r.confidence,
      lift: r.lift,
    });
    grouped.set(r.targetProductId, list);
  }

  const results = Array.from(grouped.entries()).map(([productId, entries]) => {
    entries.sort((a, b) => b.compositeScore - a.compositeScore);
    const best = entries[0]!;
    const secondarySum = entries.slice(1).reduce((acc, e) => acc + e.compositeScore, 0);
    const totalScore = Number(Math.min(1, best.compositeScore + 0.15 * secondarySum).toFixed(4));
    return {
      productId,
      score: totalScore,
      bestPairCount: best.pairCount,
      bestSupport: best.support,
      bestConfidence: best.confidence,
      bestLift: best.lift,
      matchedAnchorCount: entries.length,
    };
  });

  results.sort((a, b) => b.score - a.score || a.productId.localeCompare(b.productId));
  return results;
}

/**
 * Recomputes `ProductCoPurchase` for one tenant/store from completed `Sale` rows plus
 * unlinked `DELIVERED` `OnlineOrder` rows (`saleId IS NULL`).
 */
export async function computeAndCacheCoPurchasesForStore(
  scope: TenantDbScope & { storeId: string },
  options?: { now?: Date; maxPairsPerSource?: number },
): Promise<{
  storeId: string;
  windowDays: number;
  basketsAnalyzed: number;
  pairsCached: number;
}> {
  const now = options?.now ?? new Date();

  return withTenantTx(scope, async (tx) => {
    const config = await loadStoreRecommendationSettings(tx, scope.storeId);
    const windowDays = config.lookbackDays;
    const windowStart = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);

    const [sales, unlinkedOrders] = await Promise.all([
      tx.sale.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
          saleDate: { gte: windowStart, lte: now },
        },
        select: {
          items: {
            select: {
              productId: true,
              baseQty: true,
              returnedBaseQty: true,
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
          items: {
            select: {
              productId: true,
              actualUnitQty: true,
              status: true,
            },
          },
        },
      }),
    ]);

    const baskets: string[][] = [];
    for (const sale of sales) {
      const items = sale.items
        .filter((it) => Number(it.baseQty.toString()) - Number(it.returnedBaseQty.toString()) > 0)
        .map((it) => it.productId);
      if (items.length > 0) {
        baskets.push(Array.from(new Set(items)));
      }
    }
    for (const order of unlinkedOrders) {
      const items = order.items
        .filter(
          (it) =>
            it.status !== "OUT_OF_STOCK" &&
            it.status !== "CANCELLED" &&
            Number(it.actualUnitQty.toString()) > 0,
        )
        .map((it) => it.productId);
      if (items.length > 0) {
        baskets.push(Array.from(new Set(items)));
      }
    }

    const rules = computeCoPurchaseRules(baskets, {
      minPairCount: config.minPairCount,
      minSupport: config.minSupport,
      minConfidence: config.minConfidence,
      minLift: config.minLift,
      maxPairsPerSource: options?.maxPairsPerSource ?? 20,
    });

    await tx.productCoPurchase.deleteMany({
      where: {
        tenantId: scope.tenantId,
        storeId: scope.storeId,
        windowDays,
      },
    });

    if (rules.length > 0) {
      await tx.productCoPurchase.createMany({
        data: rules.map((r) => ({
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          sourceProductId: r.sourceProductId,
          targetProductId: r.targetProductId,
          windowDays,
          pairCount: r.pairCount,
          sourceOrderCount: r.sourceOrderCount,
          targetOrderCount: r.targetOrderCount,
          totalBaskets: r.totalBaskets,
          support: r.support,
          confidence: r.confidence,
          lift: r.lift,
          compositeScore: r.compositeScore,
          computedAt: now,
        })),
      });
    }

    return {
      storeId: scope.storeId,
      windowDays,
      basketsAnalyzed: baskets.length,
      pairsCached: rules.length,
    };
  });
}

async function hydrateFilteredSection(params: {
  tx: Parameters<Parameters<typeof withPublicStoreTx>[1]>[0];
  tenantId: string;
  storeId: string;
  type: "FREQUENTLY_BOUGHT_TOGETHER" | "COMPLETE_YOUR_BASKET";
  algorithm: string;
  fallbackUsed: boolean;
  label: string;
  candidates: ScoredRecommendationCandidate[];
  rules: Array<{
    id: string;
    recommendationType: RecommendationSectionDto["type"] | null;
    action: "PIN" | "EXCLUDE" | "PROMOTE";
    sourceProductId: string | null;
    targetProductId: string;
    priority: number;
    isActive: boolean;
    startsAt: Date | null;
    endsAt: Date | null;
  }>;
  sourceProductId?: string | null;
  excludeProductIds?: string[];
  limit: number;
  now: Date;
}): Promise<RecommendationSectionDto> {
  const candidateIds = new Set<string>([
    ...params.candidates.map((c) => c.productId),
    ...params.rules.filter((r) => r.action === "PIN").map((r) => r.targetProductId),
  ]);

  if (candidateIds.size === 0) {
    return {
      type: params.type,
      algorithm: params.algorithm,
      fallbackUsed: params.fallbackUsed,
      label: params.label,
      items: [],
    };
  }

  const productRows = await params.tx.product.findMany({
    where: {
      id: { in: Array.from(candidateIds) },
      storeId: params.storeId,
      isActive: true,
      onlineVisible: true,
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
      tenantId: params.tenantId,
      storeId: params.storeId,
      categoryId: row.category.id,
      brand: row.brand,
      isActive: true,
      onlineVisible: true,
      availableBaseQty: Math.max(0, onHand - reserved),
    });
  }

  const filtered = filterEligibleRecommendations({
    tenantId: params.tenantId,
    storeId: params.storeId,
    recommendationType: params.type,
    candidates: params.candidates.map((c) => ({
      ...c,
      categoryId: eligibilityById.get(c.productId)?.categoryId ?? c.categoryId,
      brand: eligibilityById.get(c.productId)?.brand ?? c.brand,
    })),
    eligibilityById,
    rules: params.rules,
    sourceProductId: params.sourceProductId,
    excludeProductIds: params.excludeProductIds,
    limit: params.limit,
    now: params.now,
  });

  return {
    type: params.type,
    algorithm: params.algorithm,
    fallbackUsed: params.fallbackUsed,
    label: params.label,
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
}

export async function getFrequentlyBoughtTogetherForStorefront(params: {
  slug: string;
  productId: string;
  limit?: number;
  excludeProductIds?: string[];
}): Promise<RecommendationSectionDto> {
  const resolved = await resolvePublicStoreBySlug(params.slug);
  if (!resolved) {
    return {
      type: "FREQUENTLY_BOUGHT_TOGETHER",
      algorithm: MARKET_BASKET_ALGORITHM,
      fallbackUsed: true,
      label: "Frequently Bought Together",
      items: [],
    };
  }

  const limit = Math.min(12, Math.max(1, params.limit ?? 6));

  return withPublicStoreTx(resolved.storeId, async (tx) => {
    const now = new Date();
    const [config, pairRows, curatedRows, rules] = await Promise.all([
      loadStoreRecommendationSettings(tx, resolved.storeId),
      tx.productCoPurchase.findMany({
        where: {
          storeId: resolved.storeId,
          sourceProductId: params.productId,
        },
        orderBy: [{ compositeScore: "desc" }, { pairCount: "desc" }],
        take: limit * 3,
      }),
      tx.productRelation.findMany({
        where: {
          storeId: resolved.storeId,
          sourceProductId: params.productId,
          relationType: "COMPLEMENTARY",
        },
        orderBy: [{ weight: "desc" }],
        take: limit * 2,
      }),
      tx.merchantRecommendationRule.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          OR: [
            { recommendationType: null },
            { recommendationType: "FREQUENTLY_BOUGHT_TOGETHER" },
          ],
        },
      }),
    ]);

    if (!config.enabledTypes.includes("FREQUENTLY_BOUGHT_TOGETHER")) {
      return {
        type: "FREQUENTLY_BOUGHT_TOGETHER",
        algorithm: MARKET_BASKET_ALGORITHM,
        fallbackUsed: false,
        label: "Frequently Bought Together",
        items: [],
      };
    }

    const candidates: ScoredRecommendationCandidate[] = [];
    const seen = new Set<string>();
    let fallbackUsed = false;
    let algorithm = MARKET_BASKET_ALGORITHM;
    let label = "Frequently Bought Together";

    for (const pair of pairRows) {
      candidates.push({
        productId: pair.targetProductId,
        score: Number(pair.compositeScore.toString()),
        algorithm: MARKET_BASKET_ALGORITHM,
        reasonCode: "CO_PURCHASE",
        reasonLabel: "Frequently bought together",
        categoryId: "",
        brand: null,
        metrics: {
          pairCount: pair.pairCount,
          support: Number(pair.support.toString()),
          confidence: Number(pair.confidence.toString()),
          lift: Number(pair.lift.toString()),
        },
      });
      seen.add(pair.targetProductId);
    }

    for (const rel of curatedRows) {
      if (seen.has(rel.targetProductId)) continue;
      candidates.push({
        productId: rel.targetProductId,
        score: Number(Math.min(1, Number(rel.weight.toString()) * 0.8).toFixed(4)),
        algorithm: CURATED_COMPLEMENT_ALGORITHM,
        reasonCode: "CURATED_PAIR",
        reasonLabel: "Goes well with this",
        categoryId: "",
        brand: null,
      });
      seen.add(rel.targetProductId);
    }

    if (pairRows.length === 0 && curatedRows.length > 0) {
      fallbackUsed = true;
      algorithm = CURATED_COMPLEMENT_ALGORITHM;
      label = "Pairs Well With This";
    } else if (candidates.length === 0) {
      // Honest cold-start: do NOT claim "Frequently Bought Together" with 0 qualifying pairs!
      fallbackUsed = true;
      label = "Frequently Bought Together";
    }

    return hydrateFilteredSection({
      tx,
      tenantId: resolved.tenantId,
      storeId: resolved.storeId,
      type: "FREQUENTLY_BOUGHT_TOGETHER",
      algorithm,
      fallbackUsed,
      label,
      candidates,
      rules,
      sourceProductId: params.productId,
      excludeProductIds: params.excludeProductIds,
      limit,
      now,
    });
  });
}

export async function getCompleteYourBasketForStorefront(params: {
  slug: string;
  cartProductIds: string[];
  limit?: number;
}): Promise<RecommendationSectionDto> {
  const resolved = await resolvePublicStoreBySlug(params.slug);
  if (!resolved) {
    return {
      type: "COMPLETE_YOUR_BASKET",
      algorithm: MARKET_BASKET_ALGORITHM,
      fallbackUsed: true,
      label: "Complete Your Basket",
      items: [],
    };
  }

  const limit = Math.min(12, Math.max(1, params.limit ?? 6));
  const cartIds = Array.from(new Set(params.cartProductIds)).filter(Boolean);

  return withPublicStoreTx(resolved.storeId, async (tx) => {
    const now = new Date();
    const [config, pairRows, curatedRows, rules] = await Promise.all([
      loadStoreRecommendationSettings(tx, resolved.storeId),
      cartIds.length > 0
        ? tx.productCoPurchase.findMany({
            where: {
              storeId: resolved.storeId,
              sourceProductId: { in: cartIds },
            },
            orderBy: [{ compositeScore: "desc" }],
            take: Math.max(30, limit * 5),
          })
        : Promise.resolve([]),
      cartIds.length > 0
        ? tx.productRelation.findMany({
            where: {
              storeId: resolved.storeId,
              sourceProductId: { in: cartIds },
              relationType: "COMPLEMENTARY",
            },
            orderBy: [{ weight: "desc" }],
            take: limit * 3,
          })
        : Promise.resolve([]),
      tx.merchantRecommendationRule.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          OR: [
            { recommendationType: null },
            { recommendationType: "COMPLETE_YOUR_BASKET" },
          ],
        },
      }),
    ]);

    if (!config.enabledTypes.includes("COMPLETE_YOUR_BASKET")) {
      return {
        type: "COMPLETE_YOUR_BASKET",
        algorithm: MARKET_BASKET_ALGORITHM,
        fallbackUsed: false,
        label: "Complete Your Basket",
        items: [],
      };
    }

    const scoredPairs = scoreBasketComplements(
      cartIds,
      pairRows.map((p) => ({
        sourceProductId: p.sourceProductId,
        targetProductId: p.targetProductId,
        compositeScore: Number(p.compositeScore.toString()),
        pairCount: p.pairCount,
        support: Number(p.support.toString()),
        confidence: Number(p.confidence.toString()),
        lift: Number(p.lift.toString()),
      })),
    );

    const candidates: ScoredRecommendationCandidate[] = scoredPairs.map((item) => ({
      productId: item.productId,
      score: item.score,
      algorithm: MARKET_BASKET_ALGORITHM,
      reasonCode: item.matchedAnchorCount > 1 ? "MULTI_ITEM_PAIR" : "CO_PURCHASE",
      reasonLabel:
        item.matchedAnchorCount > 1 ? "Matches your basket" : "Often added together",
      categoryId: "",
      brand: null,
      metrics: {
        pairCount: item.bestPairCount,
        support: item.bestSupport,
        confidence: item.bestConfidence,
        lift: item.bestLift,
      },
    }));

    const seen = new Set(candidates.map((c) => c.productId));
    for (const rel of curatedRows) {
      if (cartIds.includes(rel.targetProductId) || seen.has(rel.targetProductId)) continue;
      candidates.push({
        productId: rel.targetProductId,
        score: Number(Math.min(1, Number(rel.weight.toString()) * 0.75).toFixed(4)),
        algorithm: CURATED_COMPLEMENT_ALGORITHM,
        reasonCode: "CURATED_PAIR",
        reasonLabel: "Pairs with your cart",
        categoryId: "",
        brand: null,
      });
      seen.add(rel.targetProductId);
    }

    let fallbackUsed = false;
    let algorithm = MARKET_BASKET_ALGORITHM;
    let label = "Complete Your Basket";

    if (candidates.length < limit) {
      // Top up with popular store items NOT already in cart (honest fallback indicator)
      const popFallback = await tx.productPopularity.findMany({
        where: {
          storeId: resolved.storeId,
          windowDays: 30,
          productId: { notIn: [...cartIds, ...Array.from(seen)] },
        },
        orderBy: [{ bestSellerScore: "desc" }],
        take: limit * 2,
      });
      if (candidates.length === 0) {
        fallbackUsed = true;
        algorithm = "popularity_fallback_v1";
        label = "Add Essentials to Your Basket";
      }
      for (const pop of popFallback) {
        if (seen.has(pop.productId)) continue;
        candidates.push({
          productId: pop.productId,
          score: Number((Number(pop.bestSellerScore.toString()) * 0.5).toFixed(4)),
          algorithm: "popularity_fallback_v1",
          reasonCode: "POPULAR_COMPLEMENT_FALLBACK",
          reasonLabel: "Popular in store",
          categoryId: "",
          brand: null,
        });
        seen.add(pop.productId);
      }
    }

    return hydrateFilteredSection({
      tx,
      tenantId: resolved.tenantId,
      storeId: resolved.storeId,
      type: "COMPLETE_YOUR_BASKET",
      algorithm,
      fallbackUsed,
      label,
      candidates,
      rules,
      excludeProductIds: cartIds,
      limit,
      now,
    });
  });
}
