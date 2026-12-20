import {
  mapPublicProductDto,
  PUBLIC_PRODUCT_SELECT,
  resolvePublicStoreBySlug,
  type PublicProductDto,
} from "@/modules/online-store/storefront.queries";
import { withPublicStoreTx, withTenantTx, type TenantDbScope } from "@/shared/db/tenant-tx";
import { DEFAULT_CONTENT_WEIGHTS, loadStoreRecommendationSettings } from "./config";
import { filterEligibleRecommendations } from "./recommendation-filter";
import type {
  ContentFeatureProfile,
  ContentSimilarityWeights,
  NormalizedPackSize,
  ProductContentInput,
  ProductEligibilityInfo,
  RecommendationSectionDto,
  ScoredRecommendationCandidate,
} from "./types";

export const CONTENT_SIMILARITY_ALGORITHM = "content_similarity_v1";

const TOKEN_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "of",
  "in",
  "pack",
  "pkt",
  "pouch",
  "bottle",
  "jar",
  "box",
  "cup",
  "bar",
  "tin",
  "loose",
  "fresh",
  "new",
  "rs",
  "kg",
  "kgs",
  "g",
  "gm",
  "gms",
  "gram",
  "grams",
  "l",
  "ltr",
  "litre",
  "litres",
  "ml",
  "pcs",
  "pc",
  "piece",
  "pieces",
]);

/**
 * Extracts a normalized pack size in grams (MASS), millilitres (VOLUME), or count (COUNT)
 * from product name / unit metadata without guessing incompatible domains.
 */
export function parsePackSizeFromText(
  name: string,
  measurementType: ProductContentInput["measurementType"],
  baseUnitCode?: string,
  defaultSaleFactorToBase?: number,
): NormalizedPackSize | null {
  const match = /(\d+(?:\.\d+)?)\s*(kg|kgs|gm|gms|gram|grams|g|ml|ltr|litre|litres|l|pcs|pc)\b/i.exec(
    name,
  );
  if (match) {
    const qty = Number(match[1]);
    const unit = match[2]!.toLowerCase();
    if (Number.isFinite(qty) && qty > 0) {
      if (unit === "kg" || unit === "kgs") {
        return { domain: "MASS", amountBase: qty * 1000 };
      }
      if (unit === "g" || unit === "gm" || unit === "gms" || unit === "gram" || unit === "grams") {
        return { domain: "MASS", amountBase: qty };
      }
      if (unit === "l" || unit === "ltr" || unit === "litre" || unit === "litres") {
        return { domain: "VOLUME", amountBase: qty * 1000 };
      }
      if (unit === "ml") {
        return { domain: "VOLUME", amountBase: qty };
      }
      if (unit === "pc" || unit === "pcs") {
        return { domain: "COUNT", amountBase: qty };
      }
    }
  }

  // Fallback to default sale unit factor when explicit size isn't inside name
  const code = (baseUnitCode ?? "").toLowerCase();
  const factor = defaultSaleFactorToBase && defaultSaleFactorToBase > 0 ? defaultSaleFactorToBase : 1;
  if (measurementType === "MASS") {
    return { domain: "MASS", amountBase: code === "kg" ? factor * 1000 : factor };
  }
  if (measurementType === "VOLUME") {
    return { domain: "VOLUME", amountBase: code === "l" ? factor * 1000 : factor };
  }
  if (measurementType === "COUNT") {
    return { domain: "COUNT", amountBase: factor };
  }
  return null;
}

export function normalizeBrand(brand: string | null | undefined): string | null {
  if (!brand) return null;
  const cleaned = brand
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function tokenizeProductText(
  name: string,
  searchAliases?: string | null,
  tags?: string[],
): Set<string> {
  const combined = [name, searchAliases ?? "", ...(tags ?? [])].join(" ").toLowerCase();
  const rawTokens = combined
    .replace(/[\u20B9$]/g, " ")
    .replace(/[^a-z0-9\u0900-\u097F]+/g, " ")
    .split(/\s+/)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length >= 2);

  const tokens = new Set<string>();
  for (const tok of rawTokens) {
    if (TOKEN_STOPWORDS.has(tok)) continue;
    if (/^\d+(kg|gm|g|ml|l|pcs)?$/i.test(tok)) continue;
    tokens.add(tok);
  }
  return tokens;
}

export function extractContentFeatures(input: ProductContentInput): ContentFeatureProfile {
  return {
    id: input.id,
    categoryId: input.categoryId,
    categoryParentId: input.categoryParentId,
    brandNormalized: normalizeBrand(input.brand),
    tokens: tokenizeProductText(input.name, input.searchAliases, input.tags),
    measurementType: input.measurementType,
    isLoose: input.isLoose,
    effectivePrice: Math.max(0, input.effectivePrice),
    packSize: parsePackSizeFromText(
      input.name,
      input.measurementType,
      input.baseUnitCode,
      input.defaultSaleFactorToBase,
    ),
  };
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function computeContentSimilarity(
  a: ContentFeatureProfile,
  b: ContentFeatureProfile,
  weights: ContentSimilarityWeights = DEFAULT_CONTENT_WEIGHTS,
): { score: number; breakdown: Record<string, number> } {
  // 1. Category / subcategory match
  let categoryScore = 0;
  if (a.categoryId && b.categoryId) {
    if (a.categoryId === b.categoryId) {
      categoryScore = 1.0;
    } else if (
      (a.categoryParentId && a.categoryParentId === b.categoryParentId) ||
      a.categoryParentId === b.categoryId ||
      b.categoryParentId === a.categoryId
    ) {
      categoryScore = 0.6;
    }
  }

  // 2. Token / Hinglish alias overlap
  const tokenScore = jaccardSimilarity(a.tokens, b.tokens);

  // 3. Price proximity
  const maxPrice = Math.max(a.effectivePrice, b.effectivePrice, 1);
  const priceScore =
    a.effectivePrice > 0 && b.effectivePrice > 0
      ? Math.max(0, 1 - Math.abs(a.effectivePrice - b.effectivePrice) / maxPrice)
      : 0;

  // 4. Brand match (soft weight so competing brands still surface)
  const brandScore =
    a.brandNormalized && b.brandNormalized && a.brandNormalized === b.brandNormalized ? 1.0 : 0.0;

  // 5. Measurement & loose flag compatibility
  let measurementScore = 0;
  if (a.measurementType === b.measurementType) {
    measurementScore = a.isLoose === b.isLoose ? 1.0 : 0.6;
  }

  // 6. Log-ratio pack size proximity (within 10x scale)
  let packSizeScore = 0;
  if (
    a.packSize &&
    b.packSize &&
    a.packSize.domain === b.packSize.domain &&
    a.packSize.amountBase > 0 &&
    b.packSize.amountBase > 0
  ) {
    const ratioDiff = Math.abs(Math.log(a.packSize.amountBase) - Math.log(b.packSize.amountBase));
    packSizeScore = Math.max(0, 1 - ratioDiff / Math.log(10));
  }

  const totalScore =
    weights.category * categoryScore +
    weights.tokens * tokenScore +
    weights.price * priceScore +
    weights.brand * brandScore +
    weights.measurement * measurementScore +
    weights.packSize * packSizeScore;

  return {
    score: Number(Math.min(1, Math.max(0, totalScore)).toFixed(4)),
    breakdown: {
      category: Number(categoryScore.toFixed(3)),
      tokens: Number(tokenScore.toFixed(3)),
      price: Number(priceScore.toFixed(3)),
      brand: Number(brandScore.toFixed(3)),
      measurement: Number(measurementScore.toFixed(3)),
      packSize: Number(packSizeScore.toFixed(3)),
    },
  };
}

export function buildSimilarReasonCode(breakdown: Record<string, number>): {
  reasonCode: string;
  reasonLabel: string;
} {
  if ((breakdown.tokens ?? 0) >= 0.25 && (breakdown.category ?? 0) >= 0.6) {
    return { reasonCode: "SIMILAR_TYPE_AND_CATEGORY", reasonLabel: "Similar item" };
  }
  if ((breakdown.brand ?? 0) === 1 && (breakdown.category ?? 0) >= 0.6) {
    return { reasonCode: "SAME_BRAND_VARIANT", reasonLabel: "Same brand option" };
  }
  if ((breakdown.category ?? 0) === 1) {
    return { reasonCode: "SAME_CATEGORY", reasonLabel: "Same category" };
  }
  if ((breakdown.category ?? 0) >= 0.6) {
    return { reasonCode: "RELATED_CATEGORY", reasonLabel: "Related category" };
  }
  return { reasonCode: "SIMILAR_ATTRIBUTES", reasonLabel: "Similar price & pack" };
}

export function rankSimilarProducts(params: {
  source: ProductContentInput;
  pool: ProductContentInput[];
  weights?: ContentSimilarityWeights;
  minScore?: number;
  limit?: number;
  relationBoostByTargetId?: Map<string, number>;
}): ScoredRecommendationCandidate[] {
  const weights = params.weights ?? DEFAULT_CONTENT_WEIGHTS;
  const minScore = params.minScore ?? 0.25;
  const limit = params.limit ?? 12;

  const sourceFeatures = extractContentFeatures(params.source);
  const ranked: ScoredRecommendationCandidate[] = [];

  for (const candidate of params.pool) {
    if (candidate.id === params.source.id) continue;
    if (candidate.tenantId !== params.source.tenantId || candidate.storeId !== params.source.storeId) {
      continue;
    }
    if (!candidate.isActive || !candidate.onlineVisible || candidate.availableBaseQty <= 0) {
      continue;
    }

    const candFeatures = extractContentFeatures(candidate);
    const { score: baseScore, breakdown } = computeContentSimilarity(
      sourceFeatures,
      candFeatures,
      weights,
    );

    const relBoost = params.relationBoostByTargetId?.get(candidate.id) ?? 0;
    const finalScore = Number(Math.min(1, baseScore + relBoost * 0.25).toFixed(4));
    if (finalScore < minScore && relBoost <= 0) continue;

    const { reasonCode, reasonLabel } =
      relBoost > 0 && baseScore < minScore
        ? { reasonCode: "CURATED_SIMILAR", reasonLabel: "Suggested alternative" }
        : buildSimilarReasonCode(breakdown);

    ranked.push({
      productId: candidate.id,
      score: finalScore,
      algorithm: CONTENT_SIMILARITY_ALGORITHM,
      reasonCode,
      reasonLabel,
      categoryId: candidate.categoryId,
      brand: candidate.brand,
      metrics: { contentBreakdown: breakdown },
    });
  }

  ranked.sort((a, b) => b.score - a.score || a.productId.localeCompare(b.productId));
  return ranked.slice(0, limit);
}

type RawCatalogRow = {
  id: string;
  tenantId: string;
  storeId: string;
  name: string;
  brand: string | null;
  searchAliases: string | null;
  categoryId: string;
  measurementType: ProductContentInput["measurementType"];
  isLoose: boolean;
  sellingPrice: { toString: () => string };
  onlinePriceOverride: { toString: () => string } | null;
  defaultSaleUnitId: string;
  isActive: boolean;
  onlineVisible: boolean;
  category: { parentId: string | null };
  baseUnit: { code: string };
  inventoryBalance: { onHandQty: { toString: () => string }; reservedQty: { toString: () => string } } | null;
  productUnits: Array<{ unitId: string; factorToBase: { toString: () => string }; isDefaultSale: boolean }>;
};

function mapRawToContentInput(row: RawCatalogRow): ProductContentInput {
  const defaultUnit =
    row.productUnits.find((u) => u.unitId === row.defaultSaleUnitId || u.isDefaultSale) ??
    row.productUnits[0];
  const onHand = Number(row.inventoryBalance?.onHandQty.toString() ?? "0");
  const reserved = Number(row.inventoryBalance?.reservedQty.toString() ?? "0");
  const availableBaseQty = Math.max(0, onHand - reserved);

  return {
    id: row.id,
    tenantId: row.tenantId,
    storeId: row.storeId,
    name: row.name,
    brand: row.brand,
    searchAliases: row.searchAliases,
    categoryId: row.categoryId,
    categoryParentId: row.category.parentId,
    measurementType: row.measurementType,
    isLoose: row.isLoose,
    effectivePrice: Number((row.onlinePriceOverride ?? row.sellingPrice).toString()),
    baseUnitCode: row.baseUnit.code,
    defaultSaleFactorToBase: Number(defaultUnit?.factorToBase.toString() ?? "1"),
    isActive: row.isActive,
    onlineVisible: row.onlineVisible,
    availableBaseQty,
  };
}

/**
 * Recomputes and caches `SIMILAR_PRODUCTS` rows in `ProductRecommendation` strictly
 * for the given tenant/store scope inside `withTenantTx`.
 */
export async function computeAndCacheSimilarProductsForStore(
  scope: TenantDbScope & { storeId: string },
  options?: { maxPerProduct?: number },
): Promise<{ storeId: string; productsEvaluated: number; recommendationsCached: number }> {
  const maxPerProduct = Math.min(20, Math.max(1, options?.maxPerProduct ?? 12));

  return withTenantTx(scope, async (tx) => {
    const settings = await loadStoreRecommendationSettings(tx, scope.storeId);
    const [rows, similarRelations] = await Promise.all([
      tx.product.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          isActive: true,
          onlineVisible: true,
        },
        select: {
          id: true,
          tenantId: true,
          storeId: true,
          name: true,
          brand: true,
          searchAliases: true,
          categoryId: true,
          measurementType: true,
          isLoose: true,
          sellingPrice: true,
          onlinePriceOverride: true,
          defaultSaleUnitId: true,
          isActive: true,
          onlineVisible: true,
          category: { select: { parentId: true } },
          baseUnit: { select: { code: true } },
          inventoryBalance: { select: { onHandQty: true, reservedQty: true } },
          productUnits: {
            select: { unitId: true, factorToBase: true, isDefaultSale: true },
          },
        },
      }),
      tx.productRelation.findMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          relationType: "SIMILAR",
        },
        select: {
          sourceProductId: true,
          targetProductId: true,
          weight: true,
        },
      }),
    ]);

    const inputs = (rows as unknown as RawCatalogRow[]).map(mapRawToContentInput);
    const relMapBySource = new Map<string, Map<string, number>>();
    for (const rel of similarRelations) {
      const inner = relMapBySource.get(rel.sourceProductId) ?? new Map<string, number>();
      inner.set(rel.targetProductId, Number(rel.weight.toString()));
      relMapBySource.set(rel.sourceProductId, inner);
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + settings.similarCacheTtlHours * 60 * 60 * 1000);

    // Clear stale SIMILAR_PRODUCTS cache rows for this store before bulk inserting fresh ranks
    await tx.productRecommendation.deleteMany({
      where: {
        tenantId: scope.tenantId,
        storeId: scope.storeId,
        recommendationType: "SIMILAR_PRODUCTS",
      },
    });

    const rowsToInsert: Array<{
      tenantId: string;
      storeId: string;
      sourceProductId: string;
      targetProductId: string;
      recommendationType: "SIMILAR_PRODUCTS";
      score: number;
      algorithm: string;
      reasonCode: string;
      position: number;
      computedAt: Date;
      expiresAt: Date;
    }> = [];

    for (const src of inputs) {
      const ranked = rankSimilarProducts({
        source: src,
        pool: inputs,
        weights: settings.contentWeights,
        minScore: settings.minContentScore,
        limit: maxPerProduct,
        relationBoostByTargetId: relMapBySource.get(src.id),
      });

      ranked.forEach((cand, idx) => {
        rowsToInsert.push({
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          sourceProductId: src.id,
          targetProductId: cand.productId,
          recommendationType: "SIMILAR_PRODUCTS",
          score: cand.score,
          algorithm: cand.algorithm,
          reasonCode: cand.reasonCode,
          position: idx + 1,
          computedAt: now,
          expiresAt,
        });
      });
    }

    if (rowsToInsert.length > 0) {
      await tx.productRecommendation.createMany({ data: rowsToInsert });
    }

    return {
      storeId: scope.storeId,
      productsEvaluated: inputs.length,
      recommendationsCached: rowsToInsert.length,
    };
  });
}

function buildPublicEligibilityMap(
  tenantId: string,
  storeId: string,
  rawProducts: Array<{
    id: string;
    category: { id: string };
    brand: string | null;
    inventoryBalance: { onHandQty: { toFixed: (d: number) => string }; reservedQty: { toFixed: (d: number) => string } } | null;
  }>,
): Map<string, ProductEligibilityInfo> {
  const map = new Map<string, ProductEligibilityInfo>();
  for (const row of rawProducts) {
    const onHand = Number(row.inventoryBalance?.onHandQty.toFixed(3) ?? "0");
    const reserved = Number(row.inventoryBalance?.reservedQty.toFixed(3) ?? "0");
    map.set(row.id, {
      id: row.id,
      tenantId,
      storeId,
      categoryId: row.category.id,
      brand: row.brand,
      isActive: true,
      onlineVisible: true,
      availableBaseQty: Math.max(0, onHand - reserved),
    });
  }
  return map;
}

/**
 * Fetches live stock-filtered `SIMILAR_PRODUCTS` for a storefront product page,
 * using cached `ProductRecommendation` rows when fresh and computing live otherwise.
 */
export async function getSimilarProductsForStorefront(params: {
  slug: string;
  productId: string;
  limit?: number;
  excludeProductIds?: string[];
}): Promise<RecommendationSectionDto> {
  const resolved = await resolvePublicStoreBySlug(params.slug);
  if (!resolved) {
    return {
      type: "SIMILAR_PRODUCTS",
      algorithm: CONTENT_SIMILARITY_ALGORITHM,
      fallbackUsed: true,
      label: "Similar Products",
      items: [],
    };
  }

  const limit = Math.min(20, Math.max(1, params.limit ?? 8));

  return withPublicStoreTx(resolved.storeId, async (tx) => {
    const now = new Date();
    const [config, cachedRows, rules] = await Promise.all([
      loadStoreRecommendationSettings(tx, resolved.storeId),
      tx.productRecommendation.findMany({
        where: {
          storeId: resolved.storeId,
          sourceProductId: params.productId,
          recommendationType: "SIMILAR_PRODUCTS",
          expiresAt: { gt: now },
        },
        orderBy: [{ position: "asc" }],
        take: limit * 3,
      }),
      tx.merchantRecommendationRule.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          OR: [
            { recommendationType: null },
            { recommendationType: "SIMILAR_PRODUCTS" },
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

    if (!config.enabledTypes.includes("SIMILAR_PRODUCTS")) {
      return {
        type: "SIMILAR_PRODUCTS",
        algorithm: CONTENT_SIMILARITY_ALGORITHM,
        fallbackUsed: false,
        label: "Similar Products",
        items: [],
      };
    }

    let rawCandidates: ScoredRecommendationCandidate[] = [];
    let fallbackUsed = false;

    if (cachedRows.length > 0) {
      rawCandidates = cachedRows.map((c) => ({
        productId: c.targetProductId,
        score: Number(c.score.toString()),
        algorithm: c.algorithm,
        reasonCode: c.reasonCode,
        reasonLabel:
          c.reasonCode === "SAME_BRAND_VARIANT"
            ? "Same brand option"
            : c.reasonCode === "SAME_CATEGORY"
              ? "Same category"
              : "Similar item",
        categoryId: "",
        brand: null,
      }));
    } else {
      // Cold-start live computation within the single store
      const catalogRows = await tx.product.findMany({
        where: {
          storeId: resolved.storeId,
          isActive: true,
          onlineVisible: true,
        },
        select: {
          id: true,
          tenantId: true,
          storeId: true,
          name: true,
          brand: true,
          searchAliases: true,
          categoryId: true,
          measurementType: true,
          isLoose: true,
          sellingPrice: true,
          onlinePriceOverride: true,
          defaultSaleUnitId: true,
          isActive: true,
          onlineVisible: true,
          category: { select: { parentId: true } },
          baseUnit: { select: { code: true } },
          inventoryBalance: { select: { onHandQty: true, reservedQty: true } },
          productUnits: {
            select: { unitId: true, factorToBase: true, isDefaultSale: true },
          },
        },
      });
      const contentPool = (catalogRows as unknown as RawCatalogRow[]).map(mapRawToContentInput);
      const sourceItem = contentPool.find((p) => p.id === params.productId);
      if (sourceItem) {
        rawCandidates = rankSimilarProducts({
          source: sourceItem,
          pool: contentPool,
          weights: config.contentWeights,
          minScore: config.minContentScore,
          limit: limit * 3,
        });
      }
      fallbackUsed = rawCandidates.length === 0;
    }

    const candidateIds = new Set<string>([
      ...rawCandidates.map((c) => c.productId),
      ...rules.filter((r) => r.action === "PIN").map((r) => r.targetProductId),
    ]);

    if (candidateIds.size === 0) {
      return {
        type: "SIMILAR_PRODUCTS",
        algorithm: CONTENT_SIMILARITY_ALGORITHM,
        fallbackUsed: true,
        label: "Similar Products",
        items: [],
      };
    }

    const productRows = await tx.product.findMany({
      where: {
        id: { in: Array.from(candidateIds) },
        storeId: resolved.storeId,
        isActive: true,
        onlineVisible: true,
      },
      select: PUBLIC_PRODUCT_SELECT,
    });

    const dtoById = new Map<string, PublicProductDto>();
    for (const row of productRows) {
      dtoById.set(row.id, mapPublicProductDto(row));
    }

    const eligibilityById = buildPublicEligibilityMap(
      resolved.tenantId,
      resolved.storeId,
      productRows,
    );

    const filtered = filterEligibleRecommendations({
      tenantId: resolved.tenantId,
      storeId: resolved.storeId,
      recommendationType: "SIMILAR_PRODUCTS",
      candidates: rawCandidates.map((c) => ({
        ...c,
        categoryId: eligibilityById.get(c.productId)?.categoryId ?? c.categoryId,
        brand: eligibilityById.get(c.productId)?.brand ?? c.brand,
      })),
      eligibilityById,
      rules,
      sourceProductId: params.productId,
      excludeProductIds: params.excludeProductIds,
      limit,
      now,
    });

    return {
      type: "SIMILAR_PRODUCTS",
      algorithm: CONTENT_SIMILARITY_ALGORITHM,
      fallbackUsed,
      label: "Similar Products",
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
