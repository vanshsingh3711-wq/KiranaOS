import { DEFAULT_HYBRID_WEIGHTS } from "./config";
import type { HybridFusionWeights, ScoredRecommendationCandidate } from "./types";

export const HYBRID_PERSONALIZED_ALGORITHM = "hybrid_personalized_v1";

export interface HybridSignalMaps {
  purchaseAffinity: Map<string, number>;
  coPurchase: Map<string, number>;
  contentSimilarity: Map<string, number>;
  popularity: Map<string, number>;
}

export interface HybridFusionContext {
  isSignedIn: boolean;
  hasBehaviorHistory: boolean;
  customWeights?: HybridFusionWeights;
}

function getEffectiveWeights(ctx: HybridFusionContext): HybridFusionWeights {
  if (ctx.isSignedIn) {
    return ctx.customWeights ?? DEFAULT_HYBRID_WEIGHTS;
  }
  if (ctx.hasBehaviorHistory) {
    return {
      purchaseAffinity: 0,
      coPurchase: 0.30,
      contentSimilarity: 0.35,
      popularity: 0.35,
    };
  }
  return {
    purchaseAffinity: 0,
    coPurchase: 0,
    contentSimilarity: 0,
    popularity: 1.0,
  };
}

function normalizeSignalMap(map: Map<string, number>): Map<string, number> {
  if (map.size === 0) return map;
  let max = 0;
  for (const v of map.values()) {
    if (v > max) max = v;
  }
  if (max <= 0) return new Map();
  const out = new Map<string, number>();
  for (const [k, v] of map.entries()) {
    if (v > 0) out.set(k, Math.min(1, v / max));
  }
  return out;
}

function pickExplainableReason(parts: {
  purchase: number;
  coPurchase: number;
  similarity: number;
  popularity: number;
}): { reasonCode: string; reasonLabel: string } {
  const ranked = [
    { key: "purchase", val: parts.purchase, code: "PAST_PURCHASE", label: "Based on your orders" },
    { key: "coPurchase", val: parts.coPurchase, code: "CO_PURCHASE", label: "Matches your picks" },
    {
      key: "similarity",
      val: parts.similarity,
      code: "SIMILAR_TO_RECENT",
      label: "Because you viewed similar",
    },
    { key: "popularity", val: parts.popularity, code: "BEST_SELLER", label: "Popular in store" },
  ].sort((a, b) => b.val - a.val);

  const top = ranked[0]!;
  return { reasonCode: top.code, reasonLabel: top.label };
}

/**
 * Pure weighted multi-signal fusion strictly for `PERSONALIZED` recommendations.
 * Never mixes alternatives into complementary endpoints (`SIMILAR_PRODUCTS`,
 * `FREQUENTLY_BOUGHT_TOGETHER`, `COMPLETE_YOUR_BASKET`).
 */
export function fuseHybridCandidates(
  signals: HybridSignalMaps,
  ctx: HybridFusionContext,
): ScoredRecommendationCandidate[] {
  const weights = getEffectiveWeights(ctx);
  const pNorm = normalizeSignalMap(signals.purchaseAffinity);
  const cNorm = normalizeSignalMap(signals.coPurchase);
  const sNorm = normalizeSignalMap(signals.contentSimilarity);
  const popNorm = normalizeSignalMap(signals.popularity);

  const allProductIds = new Set<string>([
    ...pNorm.keys(),
    ...cNorm.keys(),
    ...sNorm.keys(),
    ...popNorm.keys(),
  ]);

  const fused: ScoredRecommendationCandidate[] = [];
  for (const productId of allProductIds) {
    const pPart = weights.purchaseAffinity * (pNorm.get(productId) ?? 0);
    const cPart = weights.coPurchase * (cNorm.get(productId) ?? 0);
    const sPart = weights.contentSimilarity * (sNorm.get(productId) ?? 0);
    const popPart = weights.popularity * (popNorm.get(productId) ?? 0);

    const score = Number(Math.min(1, pPart + cPart + sPart + popPart).toFixed(4));
    if (score <= 0) continue;

    const { reasonCode, reasonLabel } = pickExplainableReason({
      purchase: pPart,
      coPurchase: cPart,
      similarity: sPart,
      popularity: popPart,
    });

    fused.push({
      productId,
      score,
      algorithm: HYBRID_PERSONALIZED_ALGORITHM,
      reasonCode,
      reasonLabel,
      categoryId: "",
      brand: null,
    });
  }

  fused.sort((a, b) => b.score - a.score || a.productId.localeCompare(b.productId));
  return fused;
}
