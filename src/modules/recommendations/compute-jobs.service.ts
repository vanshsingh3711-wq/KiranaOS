import { withTenantTx, type TenantDbScope } from "@/shared/db/tenant-tx";
import { computeAndCacheCoPurchasesForStore } from "./association.recommender";
import { computeAndCacheSimilarProductsForStore } from "./content-based.recommender";
import { computeCustomerProfilesForStore } from "./personalized.recommender";
import { computeAndCachePopularityForStore } from "./popularity.recommender";

export interface RecomputeStoreResult {
  storeId: string;
  similarity: { productsEvaluated: number; recommendationsCached: number };
  popularity: { windowDays: number; basketsAnalyzed: number; productsRanked: number };
  coPurchase: { windowDays: number; basketsAnalyzed: number; pairsCached: number };
  profiles: { profilesComputed: number };
  durationMs: number;
  computedAt: string;
}

/**
 * Orchestrates idempotent per-tenant recommendation precomputation inside tenant-scoped RLS transactions.
 */
export async function recomputeStoreRecommendations(
  scope: TenantDbScope & { storeId: string },
): Promise<RecomputeStoreResult> {
  const startedAt = performance.now();
  const now = new Date();

  const [similarity, popularity, coPurchase, profiles] = await Promise.all([
    computeAndCacheSimilarProductsForStore(scope),
    computeAndCachePopularityForStore(scope, { windowDays: 30, now }),
    computeAndCacheCoPurchasesForStore(scope, { now }),
    computeCustomerProfilesForStore(scope, { now }),
  ]);

  await withTenantTx(scope, (tx) =>
    tx.recommendationConfig.upsert({
      where: { storeId: scope.storeId },
      update: { lastComputedAt: now },
      create: {
        tenantId: scope.tenantId,
        storeId: scope.storeId,
        lastComputedAt: now,
      },
    }),
  );

  return {
    storeId: scope.storeId,
    similarity: {
      productsEvaluated: similarity.productsEvaluated,
      recommendationsCached: similarity.recommendationsCached,
    },
    popularity: {
      windowDays: popularity.windowDays,
      basketsAnalyzed: popularity.basketsAnalyzed,
      productsRanked: popularity.productsRanked,
    },
    coPurchase: {
      windowDays: coPurchase.windowDays,
      basketsAnalyzed: coPurchase.basketsAnalyzed,
      pairsCached: coPurchase.pairsCached,
    },
    profiles: {
      profilesComputed: profiles.profilesComputed,
    },
    durationMs: Math.round(performance.now() - startedAt),
    computedAt: now.toISOString(),
  };
}
