import {
  mapPublicProductDto,
  PUBLIC_PRODUCT_SELECT,
  resolvePublicStoreBySlug,
  type PublicProductDto,
} from "@/modules/online-store/storefront.queries";
import { withPublicStoreTx, withTenantTx, type TenantDbScope } from "@/shared/db/tenant-tx";
import { loadStoreRecommendationSettings } from "./config";
import { buildActorKey, EVENT_WEIGHT_MAP } from "./event-tracker.service";
import { filterEligibleRecommendations } from "./recommendation-filter";
import type {
  ProductEligibilityInfo,
  RecommendationSectionDto,
  ScoredRecommendationCandidate,
} from "./types";

export const BUY_AGAIN_ALGORITHM = "buy_again_cadence_v1";
export const PERSONALIZED_PROFILE_ALGORITHM = "personalized_affinity_v1";

export interface BuyAgainEntry {
  productId: string;
  score: number;
  purchaseCount: number;
  daysSinceLast: number;
  avgIntervalDays: number;
  urgencyScore: number;
  lastPurchasedAt: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function computeDecayedEventWeight(
  eventType: keyof typeof EVENT_WEIGHT_MAP,
  ageDays: number,
  halfLifeDays = 10,
): number {
  const baseWeight = EVENT_WEIGHT_MAP[eventType];
  const safeAge = Math.max(0, ageDays);
  const decay = Math.pow(0.5, safeAge / Math.max(1, halfLifeDays));
  return Number((baseWeight * decay).toFixed(4));
}

/**
 * Computes replenishment-cadence `BUY_AGAIN` scores:
 * - Urgency peaks when `daysSinceLast` approaches the shopper's historical reorder interval.
 * - `BuyAgainScore = 0.45 * urgency + 0.30 * frequency + 0.25 * recency`.
 */
export function scoreBuyAgainProducts(
  purchaseDatesByProduct: Map<string, Date[]>,
  now: Date = new Date(),
): BuyAgainEntry[] {
  const entries: BuyAgainEntry[] = [];

  for (const [productId, rawDates] of purchaseDatesByProduct.entries()) {
    if (rawDates.length === 0) continue;
    const sorted = [...rawDates].sort((a, b) => a.getTime() - b.getTime());
    const lastDate = sorted[sorted.length - 1]!;
    const daysSinceLast = Math.max(0, (now.getTime() - lastDate.getTime()) / MS_PER_DAY);

    let avgIntervalDays = 14;
    if (sorted.length >= 2) {
      let gapSum = 0;
      for (let i = 1; i < sorted.length; i += 1) {
        gapSum += Math.max(1, (sorted[i]!.getTime() - sorted[i - 1]!.getTime()) / MS_PER_DAY);
      }
      avgIntervalDays = gapSum / (sorted.length - 1);
    }

    const sigma = 0.5 * avgIntervalDays + 5;
    const urgencyScore = Math.exp(
      -Math.pow(daysSinceLast - avgIntervalDays, 2) / (2 * sigma * sigma),
    );
    const frequencyScore = Math.min(1, Math.log(1 + sorted.length) / Math.log(10));
    const recencyScore = Math.exp(-daysSinceLast / 30);

    const score = 0.45 * urgencyScore + 0.30 * frequencyScore + 0.25 * recencyScore;

    entries.push({
      productId,
      score: Number(Math.min(1, Math.max(0, score)).toFixed(4)),
      purchaseCount: sorted.length,
      daysSinceLast: Number(daysSinceLast.toFixed(1)),
      avgIntervalDays: Number(avgIntervalDays.toFixed(1)),
      urgencyScore: Number(urgencyScore.toFixed(4)),
      lastPurchasedAt: lastDate.toISOString(),
    });
  }

  entries.sort((a, b) => b.score - a.score || a.productId.localeCompare(b.productId));
  return entries;
}

/**
 * Recomputes `CustomerRecommendationProfile` per authenticated `CustomerAccount` strictly
 * inside `withTenantTx`. Only merges POS `Sale` rows when an explicit verified
 * `CustomerStoreLink` (`verifiedAt IS NOT NULL`) exists — zero implicit phone merging!
 */
export async function computeCustomerProfilesForStore(
  scope: TenantDbScope & { storeId: string },
  options?: { now?: Date; lookbackDays?: number },
): Promise<{ storeId: string; profilesComputed: number }> {
  const now = options?.now ?? new Date();
  const lookbackDays = options?.lookbackDays ?? 90;
  const eventCutoff = new Date(now.getTime() - 30 * MS_PER_DAY);
  const orderCutoff = new Date(now.getTime() - lookbackDays * MS_PER_DAY);

  return withTenantTx(scope, async (tx) => {
    const [onlineOrders, verifiedLinks, recentEvents, products] = await Promise.all([
      tx.onlineOrder.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          orderStatus: "DELIVERED",
          deliveredAt: { gte: orderCutoff, lte: now },
        },
        select: {
          customerAccountId: true,
          deliveredAt: true,
          items: {
            select: { productId: true, status: true },
          },
        },
      }),
      tx.customerStoreLink.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          verifiedAt: { not: null },
          udhaarCustomerId: { not: null },
        },
        select: {
          customerAccountId: true,
          udhaarCustomerId: true,
        },
      }),
      tx.productEvent.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          customerAccountId: { not: null },
          productId: { not: null },
          occurredAt: { gte: eventCutoff, lte: now },
        },
        select: {
          customerAccountId: true,
          productId: true,
          eventType: true,
          occurredAt: true,
        },
      }),
      tx.product.findMany({
        where: { tenantId: scope.tenantId, storeId: scope.storeId },
        select: { id: true, categoryId: true, brand: true },
      }),
    ]);

    const metaByProduct = new Map(products.map((p) => [p.id, p]));
    const purchasesByAccount = new Map<string, Map<string, Date[]>>();
    const orderCountByAccount = new Map<string, number>();
    const lastOrderByAccount = new Map<string, Date>();

    const recordPurchase = (acctId: string, productId: string, when: Date) => {
      const inner = purchasesByAccount.get(acctId) ?? new Map<string, Date[]>();
      const list = inner.get(productId) ?? [];
      list.push(when);
      inner.set(productId, list);
      purchasesByAccount.set(acctId, inner);

      const prevLast = lastOrderByAccount.get(acctId);
      if (!prevLast || when > prevLast) lastOrderByAccount.set(acctId, when);
    };

    for (const order of onlineOrders) {
      if (!order.deliveredAt) continue;
      orderCountByAccount.set(
        order.customerAccountId,
        (orderCountByAccount.get(order.customerAccountId) ?? 0) + 1,
      );
      for (const item of order.items) {
        if (item.status === "OUT_OF_STOCK" || item.status === "CANCELLED") continue;
        recordPurchase(order.customerAccountId, item.productId, order.deliveredAt);
      }
    }

    // Explicitly verified links ONLY (never implicit phone match!)
    if (verifiedLinks.length > 0) {
      const linkMap = new Map<string, string>();
      for (const link of verifiedLinks) {
        if (link.udhaarCustomerId) {
          linkMap.set(link.udhaarCustomerId, link.customerAccountId);
        }
      }
      const linkedSales = await tx.sale.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
          customerId: { in: Array.from(linkMap.keys()) },
          saleDate: { gte: orderCutoff, lte: now },
          onlineOrder: null, // skip sales already counted as OnlineOrder above
        },
        select: {
          customerId: true,
          saleDate: true,
          items: { select: { productId: true, baseQty: true, returnedBaseQty: true } },
        },
      });
      for (const sale of linkedSales) {
        if (!sale.customerId) continue;
        const acctId = linkMap.get(sale.customerId);
        if (!acctId) continue;
        orderCountByAccount.set(acctId, (orderCountByAccount.get(acctId) ?? 0) + 1);
        for (const item of sale.items) {
          if (Number(item.baseQty.toString()) - Number(item.returnedBaseQty.toString()) <= 0) {
            continue;
          }
          recordPurchase(acctId, item.productId, sale.saleDate);
        }
      }
    }

    const catAffByAccount = new Map<string, Record<string, number>>();
    const brandAffByAccount = new Map<string, Record<string, number>>();

    const addAffinity = (acctId: string, productId: string, weight: number) => {
      const meta = metaByProduct.get(productId);
      if (!meta) return;
      const cats = catAffByAccount.get(acctId) ?? {};
      cats[meta.categoryId] = Math.max(0, Number(((cats[meta.categoryId] ?? 0) + weight).toFixed(4)));
      catAffByAccount.set(acctId, cats);

      if (meta.brand) {
        const brandKey = meta.brand.trim().toLowerCase();
        const brands = brandAffByAccount.get(acctId) ?? {};
        brands[brandKey] = Math.max(0, Number(((brands[brandKey] ?? 0) + weight).toFixed(4)));
        brandAffByAccount.set(acctId, brands);
      }
    };

    for (const ev of recentEvents) {
      if (!ev.customerAccountId || !ev.productId) continue;
      const ageDays = (now.getTime() - ev.occurredAt.getTime()) / MS_PER_DAY;
      const w = computeDecayedEventWeight(ev.eventType, ageDays);
      addAffinity(ev.customerAccountId, ev.productId, w);
    }

    const accountIds = new Set<string>([
      ...purchasesByAccount.keys(),
      ...catAffByAccount.keys(),
    ]);

    for (const acctId of accountIds) {
      const buyAgain = scoreBuyAgainProducts(purchasesByAccount.get(acctId) ?? new Map(), now).slice(0, 20);
      await tx.customerRecommendationProfile.upsert({
        where: {
          storeId_customerAccountId: {
            storeId: scope.storeId,
            customerAccountId: acctId,
          },
        },
        update: {
          categoryAffinitiesJson: catAffByAccount.get(acctId) ?? {},
          brandAffinitiesJson: brandAffByAccount.get(acctId) ?? {},
          buyAgainJson: buyAgain as unknown as object,
          lastOrderAt: lastOrderByAccount.get(acctId) ?? null,
          orderCount: orderCountByAccount.get(acctId) ?? 0,
          computedAt: now,
        },
        create: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          customerAccountId: acctId,
          categoryAffinitiesJson: catAffByAccount.get(acctId) ?? {},
          brandAffinitiesJson: brandAffByAccount.get(acctId) ?? {},
          buyAgainJson: buyAgain as unknown as object,
          lastOrderAt: lastOrderByAccount.get(acctId) ?? null,
          orderCount: orderCountByAccount.get(acctId) ?? 0,
          computedAt: now,
        },
      });
    }

    return { storeId: scope.storeId, profilesComputed: accountIds.size };
  });
}

/**
 * Returns `BUY_AGAIN` products strictly for the authenticated `customerAccountId` in this store.
 * Returns empty for guests (never discloses anyone else's orders).
 */
export async function getBuyAgainProductsForStorefront(params: {
  slug: string;
  customerAccountId?: string | null;
  excludeProductIds?: string[];
  limit?: number;
}): Promise<RecommendationSectionDto> {
  if (!params.customerAccountId) {
    return {
      type: "BUY_AGAIN",
      algorithm: BUY_AGAIN_ALGORITHM,
      fallbackUsed: false,
      label: "Buy Again",
      items: [],
    };
  }

  const resolved = await resolvePublicStoreBySlug(params.slug);
  if (!resolved) {
    return {
      type: "BUY_AGAIN",
      algorithm: BUY_AGAIN_ALGORITHM,
      fallbackUsed: false,
      label: "Buy Again",
      items: [],
    };
  }

  const limit = Math.min(12, Math.max(1, params.limit ?? 8));

  const [config, profile, rules] = await Promise.all([
    withPublicStoreTx(resolved.storeId, (tx) => loadStoreRecommendationSettings(tx, resolved.storeId)),
    withTenantTx({ tenantId: resolved.tenantId, storeId: resolved.storeId }, (tx) =>
      tx.customerRecommendationProfile.findUnique({
        where: {
          storeId_customerAccountId: {
            storeId: resolved.storeId,
            customerAccountId: params.customerAccountId!,
          },
        },
      }),
    ),
    withPublicStoreTx(resolved.storeId, (tx) =>
      tx.merchantRecommendationRule.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          OR: [{ recommendationType: null }, { recommendationType: "BUY_AGAIN" }],
        },
      }),
    ),
  ]);

  if (!config.enabledTypes.includes("BUY_AGAIN")) {
    return {
      type: "BUY_AGAIN",
      algorithm: BUY_AGAIN_ALGORITHM,
      fallbackUsed: false,
      label: "Buy Again",
      items: [],
    };
  }

  let buyAgainEntries: BuyAgainEntry[] = Array.isArray(profile?.buyAgainJson)
    ? (profile.buyAgainJson as unknown as BuyAgainEntry[])
    : [];

  // Live fallback if shopper placed an order before batch profile job ran
  if (buyAgainEntries.length === 0) {
    const liveOrders = await withTenantTx(
      { tenantId: resolved.tenantId, storeId: resolved.storeId },
      (tx) =>
        tx.onlineOrder.findMany({
          where: {
            tenantId: resolved.tenantId,
            storeId: resolved.storeId,
            customerAccountId: params.customerAccountId!,
            orderStatus: "DELIVERED",
          },
          select: {
            deliveredAt: true,
            items: { select: { productId: true, status: true } },
          },
        }),
    );
    const map = new Map<string, Date[]>();
    for (const order of liveOrders) {
      if (!order.deliveredAt) continue;
      for (const item of order.items) {
        if (item.status === "OUT_OF_STOCK" || item.status === "CANCELLED") continue;
        const list = map.get(item.productId) ?? [];
        list.push(order.deliveredAt);
        map.set(item.productId, list);
      }
    }
    buyAgainEntries = scoreBuyAgainProducts(map).slice(0, limit * 2);
  }

  if (buyAgainEntries.length === 0) {
    return {
      type: "BUY_AGAIN",
      algorithm: BUY_AGAIN_ALGORITHM,
      fallbackUsed: false,
      label: "Buy Again",
      items: [],
    };
  }

  const productRows = await withPublicStoreTx(resolved.storeId, (tx) =>
    tx.product.findMany({
      where: {
        id: { in: buyAgainEntries.map((b) => b.productId) },
        storeId: resolved.storeId,
        isActive: true,
        onlineVisible: true,
      },
      select: PUBLIC_PRODUCT_SELECT,
    }),
  );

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

  const candidates: ScoredRecommendationCandidate[] = buyAgainEntries.map((e) => ({
    productId: e.productId,
    score: e.score,
    algorithm: BUY_AGAIN_ALGORITHM,
    reasonCode: "PAST_PURCHASE",
    reasonLabel: e.purchaseCount > 1 ? `Ordered ${e.purchaseCount}×` : "Ordered before",
    categoryId: eligibilityById.get(e.productId)?.categoryId ?? "",
    brand: eligibilityById.get(e.productId)?.brand ?? null,
  }));

  const filtered = filterEligibleRecommendations({
    tenantId: resolved.tenantId,
    storeId: resolved.storeId,
    recommendationType: "BUY_AGAIN",
    candidates,
    eligibilityById,
    rules: rules.filter((r) => r.action !== "PIN"), // never inject unpurchased pinned items into Buy Again
    excludeProductIds: params.excludeProductIds,
    limit,
  });

  return {
    type: "BUY_AGAIN",
    algorithm: BUY_AGAIN_ALGORITHM,
    fallbackUsed: false,
    label: "Buy Again",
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
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null),
  };
}

/**
 * Loads personalization signals for signed-in OR anonymous guest actors inside this store.
 */
export async function getPersonalizedSignalsForActor(params: {
  tenantId: string;
  storeId: string;
  customerAccountId?: string | null;
  anonVisitorId?: string | null;
}): Promise<{
  isSignedIn: boolean;
  recentProductIds: string[];
  categoryAffinities: Record<string, number>;
  brandAffinities: Record<string, number>;
  buyAgainEntries: BuyAgainEntry[];
}> {
  const actorKey = buildActorKey({
    customerAccountId: params.customerAccountId,
    anonVisitorId: params.anonVisitorId,
  });

  if (!actorKey) {
    return {
      isSignedIn: false,
      recentProductIds: [],
      categoryAffinities: {},
      brandAffinities: {},
      buyAgainEntries: [],
    };
  }

  return withTenantTx({ tenantId: params.tenantId, storeId: params.storeId }, async (tx) => {
    const [interactions, profile] = await Promise.all([
      tx.customerProductInteraction.findMany({
        where: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          actorKey,
        },
        orderBy: [{ affinityScore: "desc" }, { lastInteractedAt: "desc" }],
        take: 20,
        include: { product: { select: { categoryId: true, brand: true } } },
      }),
      params.customerAccountId
        ? tx.customerRecommendationProfile.findUnique({
            where: {
              storeId_customerAccountId: {
                storeId: params.storeId,
                customerAccountId: params.customerAccountId,
              },
            },
          })
        : Promise.resolve(null),
    ]);

    const categoryAffinities: Record<string, number> =
      profile?.categoryAffinitiesJson && typeof profile.categoryAffinitiesJson === "object"
        ? { ...(profile.categoryAffinitiesJson as Record<string, number>) }
        : {};
    const brandAffinities: Record<string, number> =
      profile?.brandAffinitiesJson && typeof profile.brandAffinitiesJson === "object"
        ? { ...(profile.brandAffinitiesJson as Record<string, number>) }
        : {};

    for (const row of interactions) {
      const score = Number(row.affinityScore.toString());
      if (score <= 0) continue;
      if (!profile) {
        categoryAffinities[row.product.categoryId] =
          (categoryAffinities[row.product.categoryId] ?? 0) + score;
        if (row.product.brand) {
          const bKey = row.product.brand.trim().toLowerCase();
          brandAffinities[bKey] = (brandAffinities[bKey] ?? 0) + score;
        }
      }
    }

    return {
      isSignedIn: Boolean(params.customerAccountId),
      recentProductIds: interactions.map((i) => i.productId),
      categoryAffinities,
      brandAffinities,
      buyAgainEntries: Array.isArray(profile?.buyAgainJson)
        ? (profile.buyAgainJson as unknown as BuyAgainEntry[])
        : [],
    };
  });
}
