import { z } from "zod";
import type { DbTransactionClient } from "@/shared/db/prisma";
import type {
  ContentSimilarityWeights,
  HybridFusionWeights,
  RecommendationType,
  StoreRecommendationSettings,
} from "./types";

export const ALL_RECOMMENDATION_TYPES: readonly RecommendationType[] = [
  "SIMILAR_PRODUCTS",
  "FREQUENTLY_BOUGHT_TOGETHER",
  "COMPLETE_YOUR_BASKET",
  "BUY_AGAIN",
  "POPULAR_IN_STORE",
  "PERSONALIZED",
] as const;

export const DEFAULT_CONTENT_WEIGHTS: ContentSimilarityWeights = {
  category: 0.30,
  tokens: 0.25,
  price: 0.15,
  brand: 0.12,
  measurement: 0.10,
  packSize: 0.08,
};

export const DEFAULT_HYBRID_WEIGHTS: HybridFusionWeights = {
  purchaseAffinity: 0.35,
  coPurchase: 0.25,
  contentSimilarity: 0.20,
  popularity: 0.20,
};

export const DEFAULT_RECOMMENDATION_SETTINGS: StoreRecommendationSettings = {
  enabledTypes: [...ALL_RECOMMENDATION_TYPES],
  maxItemsPerSection: 8,
  lookbackDays: 90,
  minPairCount: 2,
  minSupport: 0.02,
  minConfidence: 0.15,
  minLift: 1.1,
  minContentScore: 0.25,
  similarCacheTtlHours: 24,
  contentWeights: { ...DEFAULT_CONTENT_WEIGHTS },
  hybridWeights: { ...DEFAULT_HYBRID_WEIGHTS },
};

const contentWeightsSchema = z.object({
  category: z.number().min(0).max(1),
  tokens: z.number().min(0).max(1),
  price: z.number().min(0).max(1),
  brand: z.number().min(0).max(1),
  measurement: z.number().min(0).max(1),
  packSize: z.number().min(0).max(1),
});

const hybridWeightsSchema = z.object({
  purchaseAffinity: z.number().min(0).max(1),
  coPurchase: z.number().min(0).max(1),
  contentSimilarity: z.number().min(0).max(1),
  popularity: z.number().min(0).max(1),
});

function normalizeWeights<T extends { [K in keyof T]: number }>(weights: T, fallback: T): T {
  const entries = Object.entries(weights) as Array<[keyof T, number]>;
  const sum = entries.reduce((acc, [, v]) => acc + v, 0);
  if (sum <= 0 || !Number.isFinite(sum)) {
    return { ...fallback };
  }
  const normalized = { ...weights };
  for (const [k, v] of entries) {
    normalized[k] = Number((v / sum).toFixed(6)) as T[keyof T];
  }
  return normalized;
}

export function resolveContentWeights(raw: unknown): ContentSimilarityWeights {
  const parsed = contentWeightsSchema.safeParse(raw);
  if (!parsed.success) {
    return { ...DEFAULT_CONTENT_WEIGHTS };
  }
  return normalizeWeights(parsed.data, DEFAULT_CONTENT_WEIGHTS);
}

export function resolveHybridWeights(raw: unknown): HybridFusionWeights {
  const parsed = hybridWeightsSchema.safeParse(raw);
  if (!parsed.success) {
    return { ...DEFAULT_HYBRID_WEIGHTS };
  }
  return normalizeWeights(parsed.data, DEFAULT_HYBRID_WEIGHTS);
}

export async function loadStoreRecommendationSettings(
  tx: DbTransactionClient,
  storeId: string,
): Promise<StoreRecommendationSettings> {
  const row = await tx.recommendationConfig.findUnique({
    where: { storeId },
  });

  if (!row) {
    return {
      ...DEFAULT_RECOMMENDATION_SETTINGS,
      enabledTypes: [...DEFAULT_RECOMMENDATION_SETTINGS.enabledTypes],
      contentWeights: { ...DEFAULT_CONTENT_WEIGHTS },
      hybridWeights: { ...DEFAULT_HYBRID_WEIGHTS },
    };
  }

  const validTypes = row.enabledTypes.filter((t): t is RecommendationType =>
    (ALL_RECOMMENDATION_TYPES as readonly string[]).includes(t),
  );

  return {
    enabledTypes: validTypes,
    maxItemsPerSection: Math.min(24, Math.max(1, row.maxItemsPerSection)),
    lookbackDays: Math.min(365, Math.max(7, row.lookbackDays)),
    minPairCount: Math.max(1, row.minPairCount),
    minSupport: Number(row.minSupport.toString()),
    minConfidence: Number(row.minConfidence.toString()),
    minLift: Number(row.minLift.toString()),
    minContentScore: DEFAULT_RECOMMENDATION_SETTINGS.minContentScore,
    similarCacheTtlHours: DEFAULT_RECOMMENDATION_SETTINGS.similarCacheTtlHours,
    contentWeights: resolveContentWeights(row.contentWeightsJson),
    hybridWeights: resolveHybridWeights(row.hybridWeightsJson),
  };
}
