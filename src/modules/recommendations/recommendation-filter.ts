import type {
  FilterRecommendationsInput,
  MerchantRuleRecord,
  ScoredRecommendationCandidate,
} from "./types";

function isRuleActive(
  rule: MerchantRuleRecord,
  recommendationType: FilterRecommendationsInput["recommendationType"],
  sourceProductId: string | null | undefined,
  now: Date,
): boolean {
  if (!rule.isActive) return false;
  if (rule.startsAt && rule.startsAt.getTime() > now.getTime()) return false;
  if (rule.endsAt && rule.endsAt.getTime() < now.getTime()) return false;
  if (rule.recommendationType && rule.recommendationType !== recommendationType) return false;
  if (rule.sourceProductId) {
    if (!sourceProductId || rule.sourceProductId !== sourceProductId) return false;
  }
  return true;
}

/**
 * Authoritative business-rule gate enforcing:
 *  - Exact tenant & store ownership
 *  - Active + storefront-visible + live available stock > 0
 *  - Context product & cart exclusion
 *  - Active merchant EXCLUDE overrides
 *  - Active merchant PIN promotions (only when eligible & in stock)
 *  - Optional per-category diversification cap
 */
export function filterEligibleRecommendations(
  input: FilterRecommendationsInput,
): ScoredRecommendationCandidate[] {
  const now = input.now ?? new Date();
  const limit = Math.max(0, input.limit);
  if (limit === 0) return [];

  const excludedIds = new Set<string>();
  if (input.sourceProductId) {
    excludedIds.add(input.sourceProductId);
  }
  if (input.excludeProductIds) {
    for (const id of input.excludeProductIds) {
      excludedIds.add(id);
    }
  }

  const activeRules = (input.rules ?? []).filter((rule) =>
    isRuleActive(rule, input.recommendationType, input.sourceProductId, now),
  );

  const promoteBoostByProduct = new Map<string, number>();
  const pinnedRules: MerchantRuleRecord[] = [];

  for (const rule of activeRules) {
    if (rule.action === "EXCLUDE") {
      excludedIds.add(rule.targetProductId);
    } else if (rule.action === "PIN") {
      pinnedRules.push(rule);
    } else if (rule.action === "PROMOTE") {
      promoteBoostByProduct.set(rule.targetProductId, Math.max(
        promoteBoostByProduct.get(rule.targetProductId) ?? 0,
        0.15,
      ));
    }
  }

  const isEligible = (productId: string): boolean => {
    if (excludedIds.has(productId)) return false;
    const meta = input.eligibilityById.get(productId);
    if (!meta) return false;
    if (meta.tenantId !== input.tenantId || meta.storeId !== input.storeId) return false;
    if (!meta.isActive || !meta.onlineVisible) return false;
    if (meta.availableBaseQty <= 0) return false;
    return true;
  };

  // Deduplicate keeping highest-scoring entry per productId
  const bestByProduct = new Map<string, ScoredRecommendationCandidate>();
  for (const candidate of input.candidates) {
    if (!isEligible(candidate.productId)) continue;
    const boost = promoteBoostByProduct.get(candidate.productId) ?? 0;
    const adjustedScore = Number(Math.min(1.5, candidate.score + boost).toFixed(4));
    const existing = bestByProduct.get(candidate.productId);
    if (!existing || adjustedScore > existing.score) {
      bestByProduct.set(candidate.productId, {
        ...candidate,
        score: adjustedScore,
      });
    }
  }

  // Sort pinned rules deterministically by ascending priority number
  pinnedRules.sort((a, b) => a.priority - b.priority);
  const selected: ScoredRecommendationCandidate[] = [];
  const selectedIds = new Set<string>();
  const categoryCounts = new Map<string, number>();

  for (const pin of pinnedRules) {
    if (selected.length >= limit) break;
    if (selectedIds.has(pin.targetProductId)) continue;
    if (!isEligible(pin.targetProductId)) continue;
    const meta = input.eligibilityById.get(pin.targetProductId)!;
    const existing = bestByProduct.get(pin.targetProductId);
    selected.push({
      productId: pin.targetProductId,
      score: existing?.score ?? 1.0,
      algorithm: existing?.algorithm ?? "merchant_curated_v1",
      reasonCode: "MERCHANT_PIN",
      reasonLabel: "Store Pick",
      categoryId: meta.categoryId,
      brand: meta.brand,
      isMerchantPin: true,
      ...(existing?.metrics ? { metrics: existing.metrics } : {}),
    });
    selectedIds.add(pin.targetProductId);
    categoryCounts.set(meta.categoryId, (categoryCounts.get(meta.categoryId) ?? 0) + 1);
  }

  const rankedRemainder = Array.from(bestByProduct.values())
    .filter((c) => !selectedIds.has(c.productId))
    .sort((a, b) => b.score - a.score || a.productId.localeCompare(b.productId));

  const maxPerCategory = input.maxPerCategory;
  const deferred: ScoredRecommendationCandidate[] = [];

  for (const candidate of rankedRemainder) {
    if (selected.length >= limit) break;
    if (
      maxPerCategory !== undefined &&
      maxPerCategory > 0 &&
      (categoryCounts.get(candidate.categoryId) ?? 0) >= maxPerCategory
    ) {
      deferred.push(candidate);
      continue;
    }
    selected.push(candidate);
    selectedIds.add(candidate.productId);
    categoryCounts.set(
      candidate.categoryId,
      (categoryCounts.get(candidate.categoryId) ?? 0) + 1,
    );
  }

  // If diversity cap left empty slots, backfill with remaining eligible candidates
  for (const candidate of deferred) {
    if (selected.length >= limit) break;
    selected.push(candidate);
    selectedIds.add(candidate.productId);
  }

  return selected;
}
