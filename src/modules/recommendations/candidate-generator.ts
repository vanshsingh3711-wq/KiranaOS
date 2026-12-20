import { randomUUID } from "node:crypto";
import {
  mapPublicProductDto,
  PUBLIC_PRODUCT_SELECT,
  resolvePublicStoreBySlug,
  type PublicProductDto,
} from "@/modules/online-store/storefront.queries";
import { withPublicStoreTx } from "@/shared/db/tenant-tx";
import { logger } from "@/shared/logging/logger";
import {
  getCompleteYourBasketForStorefront,
  getFrequentlyBoughtTogetherForStorefront,
} from "./association.recommender";
import { loadStoreRecommendationSettings } from "./config";
import { getSimilarProductsForStorefront } from "./content-based.recommender";
import { fuseHybridCandidates, HYBRID_PERSONALIZED_ALGORITHM } from "./hybrid-ranker";
import {
  getBuyAgainProductsForStorefront,
  getPersonalizedSignalsForActor,
} from "./personalized.recommender";
import {
  COLD_START_ALGORITHM,
  getPopularProductsForStorefront,
  POPULARITY_ALGORITHM,
} from "./popularity.recommender";
import { filterEligibleRecommendations } from "./recommendation-filter";
import type {
  ProductEligibilityInfo,
  RecommendationSectionDto,
  RecommendationType,
} from "./types";

export interface PublicRecommendationResponseDto extends RecommendationSectionDto {
  impressionGroupId: string;
}

export interface GetRecommendationsInput {
  slug: string;
  type: RecommendationType;
  productId?: string;
  categoryId?: string;
  cartProductIds?: string[];
  customerAccountId?: string | null;
  anonVisitorId?: string | null;
  excludeCart?: boolean;
  mode?: "bestsellers" | "trending";
  limit?: number;
}

const DEFAULT_LABELS: Record<RecommendationType, string> = {
  SIMILAR_PRODUCTS: "Similar Products",
  FREQUENTLY_BOUGHT_TOGETHER: "Frequently Bought Together",
  COMPLETE_YOUR_BASKET: "Complete Your Basket",
  BUY_AGAIN: "Buy Again",
  POPULAR_IN_STORE: "Popular in This Store",
  PERSONALIZED: "Recommended For You",
};

async function getPersonalizedRecommendations(
  params: GetRecommendationsInput,
): Promise<RecommendationSectionDto> {
  const resolved = await resolvePublicStoreBySlug(params.slug);
  if (!resolved) {
    return {
      type: "PERSONALIZED",
      algorithm: HYBRID_PERSONALIZED_ALGORITHM,
      fallbackUsed: true,
      label: DEFAULT_LABELS.PERSONALIZED,
      items: [],
    };
  }

  const limit = Math.min(20, Math.max(1, params.limit ?? 8));
  const cartIds = Array.from(new Set(params.cartProductIds ?? [])).filter(Boolean);

  const [config, actorSignals] = await Promise.all([
    withPublicStoreTx(resolved.storeId, (tx) =>
      loadStoreRecommendationSettings(tx, resolved.storeId),
    ),
    getPersonalizedSignalsForActor({
      tenantId: resolved.tenantId,
      storeId: resolved.storeId,
      customerAccountId: params.customerAccountId,
      anonVisitorId: params.anonVisitorId,
    }),
  ]);

  if (!config.enabledTypes.includes("PERSONALIZED")) {
    return {
      type: "PERSONALIZED",
      algorithm: HYBRID_PERSONALIZED_ALGORITHM,
      fallbackUsed: false,
      label: DEFAULT_LABELS.PERSONALIZED,
      items: [],
    };
  }

  const anchorIds = Array.from(
    new Set([...actorSignals.recentProductIds.slice(0, 8), ...cartIds]),
  );
  const hasBehaviorHistory =
    anchorIds.length > 0 || actorSignals.buyAgainEntries.length > 0;

  // Cold-start guest with zero browsing/cart/purchase signals -> honest Store Popularity
  if (!hasBehaviorHistory) {
    const popular = await getPopularProductsForStorefront({
      slug: params.slug,
      categoryId: params.categoryId,
      limit,
      excludeProductIds: params.excludeCart ? cartIds : undefined,
      diversifyCategories: true,
    });
    return {
      ...popular,
      type: "PERSONALIZED",
      fallbackUsed: true,
      label: popular.fallbackUsed ? "Store Picks" : "Recommended For You",
    };
  }

  return withPublicStoreTx(resolved.storeId, async (tx) => {
    const now = new Date();
    const [coPurchaseRows, similarRows, popRows, rules] = await Promise.all([
      anchorIds.length > 0
        ? tx.productCoPurchase.findMany({
            where: {
              storeId: resolved.storeId,
              sourceProductId: { in: anchorIds },
            },
            orderBy: [{ compositeScore: "desc" }],
            take: 40,
          })
        : Promise.resolve([]),
      anchorIds.length > 0
        ? tx.productRecommendation.findMany({
            where: {
              storeId: resolved.storeId,
              sourceProductId: { in: anchorIds },
              recommendationType: "SIMILAR_PRODUCTS",
              expiresAt: { gt: now },
            },
            orderBy: [{ score: "desc" }],
            take: 40,
          })
        : Promise.resolve([]),
      tx.productPopularity.findMany({
        where: {
          storeId: resolved.storeId,
          windowDays: 30,
        },
        orderBy: [{ bestSellerScore: "desc" }],
        take: 40,
      }),
      tx.merchantRecommendationRule.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          OR: [{ recommendationType: null }, { recommendationType: "PERSONALIZED" }],
        },
      }),
    ]);

    const purchaseAffinity = new Map<string, number>();
    for (const b of actorSignals.buyAgainEntries) {
      purchaseAffinity.set(b.productId, Math.max(purchaseAffinity.get(b.productId) ?? 0, b.score));
    }

    const coPurchase = new Map<string, number>();
    for (const row of coPurchaseRows) {
      const s = Number(row.compositeScore.toString());
      coPurchase.set(row.targetProductId, Math.max(coPurchase.get(row.targetProductId) ?? 0, s));
    }

    const contentSimilarity = new Map<string, number>();
    for (const row of similarRows) {
      const s = Number(row.score.toString());
      contentSimilarity.set(
        row.targetProductId,
        Math.max(contentSimilarity.get(row.targetProductId) ?? 0, s),
      );
    }

    const popularity = new Map<string, number>();
    for (const row of popRows) {
      popularity.set(row.productId, Number(row.bestSellerScore.toString()));
    }

    // If shopper has category/brand affinities but sparse popularity cache, seed catalog picks
    const preferredCatIds = Object.keys(actorSignals.categoryAffinities);
    if (
      purchaseAffinity.size === 0 &&
      coPurchase.size === 0 &&
      contentSimilarity.size === 0 &&
      popularity.size === 0 &&
      preferredCatIds.length > 0
    ) {
      const catProducts = await tx.product.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          onlineVisible: true,
          categoryId: { in: preferredCatIds },
        },
        select: { id: true, categoryId: true },
        take: limit * 3,
      });
      for (const cp of catProducts) {
        contentSimilarity.set(cp.id, actorSignals.categoryAffinities[cp.categoryId] ?? 0.5);
      }
    }

    const fusedCandidates = fuseHybridCandidates(
      { purchaseAffinity, coPurchase, contentSimilarity, popularity },
      {
        isSignedIn: actorSignals.isSignedIn,
        hasBehaviorHistory,
        customWeights: config.hybridWeights,
      },
    );

    const candidateIds = new Set<string>([
      ...fusedCandidates.map((c) => c.productId),
      ...rules.filter((r) => r.action === "PIN").map((r) => r.targetProductId),
    ]);

    if (candidateIds.size === 0) {
      return {
        type: "PERSONALIZED",
        algorithm: popularity.size > 0 ? POPULARITY_ALGORITHM : COLD_START_ALGORITHM,
        fallbackUsed: true,
        label: "Store Picks",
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
      recommendationType: "PERSONALIZED",
      candidates: fusedCandidates.map((c) => ({
        ...c,
        categoryId: eligibilityById.get(c.productId)?.categoryId ?? c.categoryId,
        brand: eligibilityById.get(c.productId)?.brand ?? c.brand,
      })),
      eligibilityById,
      rules,
      excludeProductIds: params.excludeCart ? cartIds : undefined,
      maxPerCategory: params.categoryId ? undefined : 2,
      limit,
      now,
    });

    return {
      type: "PERSONALIZED",
      algorithm: HYBRID_PERSONALIZED_ALGORITHM,
      fallbackUsed: false,
      label: DEFAULT_LABELS.PERSONALIZED,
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
  });
}

/**
 * Single public orchestrator returning any of the 6 semantic recommendation types.
 * Never throws into storefront rendering or checkout: degrades gracefully to empty items.
 */
export async function getRecommendationsForStorefront(
  params: GetRecommendationsInput,
): Promise<PublicRecommendationResponseDto> {
  const impressionGroupId = randomUUID();
  try {
    let section: RecommendationSectionDto;

    switch (params.type) {
      case "SIMILAR_PRODUCTS":
        section = params.productId
          ? await getSimilarProductsForStorefront({
              slug: params.slug,
              productId: params.productId,
              limit: params.limit,
              excludeProductIds: params.excludeCart ? params.cartProductIds : undefined,
            })
          : {
              type: "SIMILAR_PRODUCTS",
              algorithm: "content_similarity_v1",
              fallbackUsed: true,
              label: DEFAULT_LABELS.SIMILAR_PRODUCTS,
              items: [],
            };
        break;

      case "FREQUENTLY_BOUGHT_TOGETHER":
        section = params.productId
          ? await getFrequentlyBoughtTogetherForStorefront({
              slug: params.slug,
              productId: params.productId,
              limit: params.limit,
              excludeProductIds: params.excludeCart ? params.cartProductIds : undefined,
            })
          : {
              type: "FREQUENTLY_BOUGHT_TOGETHER",
              algorithm: "market_basket_v1",
              fallbackUsed: true,
              label: DEFAULT_LABELS.FREQUENTLY_BOUGHT_TOGETHER,
              items: [],
            };
        break;

      case "COMPLETE_YOUR_BASKET":
        section = await getCompleteYourBasketForStorefront({
          slug: params.slug,
          cartProductIds: params.cartProductIds ?? [],
          limit: params.limit,
        });
        break;

      case "BUY_AGAIN":
        section = await getBuyAgainProductsForStorefront({
          slug: params.slug,
          customerAccountId: params.customerAccountId,
          excludeProductIds: params.excludeCart ? params.cartProductIds : undefined,
          limit: params.limit,
        });
        break;

      case "POPULAR_IN_STORE":
        section = await getPopularProductsForStorefront({
          slug: params.slug,
          categoryId: params.categoryId,
          mode: params.mode,
          limit: params.limit,
          excludeProductIds: params.excludeCart ? params.cartProductIds : undefined,
        });
        break;

      case "PERSONALIZED":
        section = await getPersonalizedRecommendations(params);
        break;
    }

    return {
      ...section,
      impressionGroupId,
    };
  } catch (err) {
    logger.warn(
      {
        slug: params.slug,
        type: params.type,
        err: err instanceof Error ? err.message : "unknown recommendation error",
      },
      "Recommendation engine degraded gracefully",
    );
    return {
      type: params.type,
      impressionGroupId,
      algorithm: "degraded_fallback_v1",
      fallbackUsed: true,
      label: DEFAULT_LABELS[params.type],
      items: [],
    };
  }
}

export async function getRecommendationsBundleForStorefront(params: {
  slug: string;
  sections: RecommendationType[];
  productId?: string;
  categoryId?: string;
  cartProductIds?: string[];
  customerAccountId?: string | null;
  anonVisitorId?: string | null;
  excludeCart?: boolean;
  limit?: number;
}): Promise<Record<string, PublicRecommendationResponseDto>> {
  const uniqueSections = Array.from(new Set(params.sections)).slice(0, 6);
  const safeLimit = Math.min(12, Math.max(1, params.limit ?? 8));

  const settled = await Promise.allSettled(
    uniqueSections.map((type) =>
      getRecommendationsForStorefront({
        slug: params.slug,
        type,
        productId: params.productId,
        categoryId: params.categoryId,
        cartProductIds: params.cartProductIds,
        customerAccountId: params.customerAccountId,
        anonVisitorId: params.anonVisitorId,
        excludeCart: params.excludeCart,
        limit: safeLimit,
      }),
    ),
  );

  const output: Record<string, PublicRecommendationResponseDto> = {};
  settled.forEach((res, idx) => {
    const type = uniqueSections[idx]!;
    if (res.status === "fulfilled") {
      output[type] = res.value;
    } else {
      output[type] = {
        type,
        impressionGroupId: randomUUID(),
        algorithm: "degraded_fallback_v1",
        fallbackUsed: true,
        label: DEFAULT_LABELS[type],
        items: [],
      };
    }
  });
  return output;
}
