import type {
  MeasurementType,
  ProductRelationType,
  RecommendationRuleAction,
  RecommendationType,
} from "@prisma/client";
import type { PublicProductDto } from "@/modules/online-store/storefront.queries";

export type {
  ProductRelationType,
  RecommendationRuleAction,
  RecommendationType,
};

export interface ContentSimilarityWeights {
  category: number;
  tokens: number;
  price: number;
  brand: number;
  measurement: number;
  packSize: number;
}

export interface HybridFusionWeights {
  purchaseAffinity: number;
  coPurchase: number;
  contentSimilarity: number;
  popularity: number;
}

export interface StoreRecommendationSettings {
  enabledTypes: RecommendationType[];
  maxItemsPerSection: number;
  lookbackDays: number;
  minPairCount: number;
  minSupport: number;
  minConfidence: number;
  minLift: number;
  minContentScore: number;
  similarCacheTtlHours: number;
  contentWeights: ContentSimilarityWeights;
  hybridWeights: HybridFusionWeights;
}

export interface ProductContentInput {
  id: string;
  tenantId: string;
  storeId: string;
  name: string;
  brand: string | null;
  searchAliases: string | null;
  categoryId: string;
  categoryParentId: string | null;
  measurementType: MeasurementType;
  isLoose: boolean;
  effectivePrice: number;
  baseUnitCode: string;
  defaultSaleFactorToBase: number;
  isActive: boolean;
  onlineVisible: boolean;
  availableBaseQty: number;
  tags?: string[];
}

export interface NormalizedPackSize {
  domain: "MASS" | "VOLUME" | "COUNT" | "OTHER";
  amountBase: number;
}

export interface ContentFeatureProfile {
  id: string;
  categoryId: string;
  categoryParentId: string | null;
  brandNormalized: string | null;
  tokens: Set<string>;
  measurementType: MeasurementType;
  isLoose: boolean;
  effectivePrice: number;
  packSize: NormalizedPackSize | null;
}

export interface ScoredRecommendationCandidate {
  productId: string;
  score: number;
  algorithm: string;
  reasonCode: string;
  reasonLabel: string;
  categoryId: string;
  brand: string | null;
  isMerchantPin?: boolean;
  metrics?: {
    pairCount?: number;
    support?: number;
    confidence?: number;
    lift?: number;
    contentBreakdown?: Record<string, number>;
  };
}

export interface MerchantRuleRecord {
  id: string;
  recommendationType: RecommendationType | null;
  action: RecommendationRuleAction;
  sourceProductId: string | null;
  targetProductId: string;
  priority: number;
  isActive: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
}

export interface ProductEligibilityInfo {
  id: string;
  tenantId: string;
  storeId: string;
  categoryId: string;
  brand: string | null;
  isActive: boolean;
  onlineVisible: boolean;
  availableBaseQty: number;
}

export interface FilterRecommendationsInput {
  tenantId: string;
  storeId: string;
  recommendationType: RecommendationType;
  candidates: ScoredRecommendationCandidate[];
  eligibilityById: Map<string, ProductEligibilityInfo>;
  rules?: MerchantRuleRecord[];
  sourceProductId?: string | null;
  excludeProductIds?: Iterable<string>;
  maxPerCategory?: number;
  limit: number;
  now?: Date;
}

export interface PublicRecommendationItemDto {
  product: PublicProductDto;
  position: number;
  score: number;
  algorithm: string;
  reasonCode: string;
  reasonLabel: string;
  metrics?: ScoredRecommendationCandidate["metrics"];
}

export interface RecommendationSectionDto {
  type: RecommendationType;
  algorithm: string;
  fallbackUsed: boolean;
  label: string;
  items: PublicRecommendationItemDto[];
}
