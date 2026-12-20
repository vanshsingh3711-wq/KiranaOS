import { z } from "zod";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { withTenantTx } from "@/shared/db/tenant-tx";

export interface StoreRecommendationScope {
  tenantId: string;
  storeId: string;
}
import {
  notFoundError,
  rateLimitedError,
  validationError,
} from "@/shared/errors/domain-error";
import {
  ALL_RECOMMENDATION_TYPES,
  DEFAULT_RECOMMENDATION_SETTINGS,
  loadStoreRecommendationSettings,
} from "./config";
import type {
  ProductRelationType,
  RecommendationRuleAction,
  RecommendationType,
} from "./types";

export const ATTRIBUTION_DISCLAIMER =
  "Attributed revenue reflects purchases following recommendation clicks/impressions and is distinct from incremental A/B lift.";

const RECOMPUTE_COOLDOWN_MS = 60 * 1000;
const lastRecomputeByStore = new Map<string, number>();

export function checkRecomputeRateLimit(storeId: string): void {
  const now = Date.now();
  const prev = lastRecomputeByStore.get(storeId);
  if (prev !== undefined && now - prev < RECOMPUTE_COOLDOWN_MS) {
    const waitSec = Math.ceil((RECOMPUTE_COOLDOWN_MS - (now - prev)) / 1000);
    throw rateLimitedError(
      `Recommendations were just refreshed. Please wait ${waitSec}s before running again.`,
    );
  }
  lastRecomputeByStore.set(storeId, now);
}

export function resetRecomputeRateLimits(): void {
  lastRecomputeByStore.clear();
}

const recTypeEnum = z.enum(ALL_RECOMMENDATION_TYPES as [RecommendationType, ...RecommendationType[]]);

export const updateRecommendationConfigSchema = z.object({
  enabledTypes: z.array(recTypeEnum).max(6).optional(),
  maxItemsPerSection: z.number().int().min(1).max(24).optional(),
  lookbackDays: z.number().int().min(7).max(365).optional(),
  minPairCount: z.number().int().min(1).max(100).optional(),
  minSupport: z.number().min(0.001).max(1).optional(),
  minConfidence: z.number().min(0.01).max(1).optional(),
  minLift: z.number().min(0.5).max(50).optional(),
});

export type UpdateRecommendationConfigInput = z.infer<typeof updateRecommendationConfigSchema>;

export const createMerchantRuleSchema = z.object({
  recommendationType: recTypeEnum.nullable().optional(),
  action: z.enum(["PIN", "EXCLUDE", "PROMOTE"]),
  sourceProductId: z.string().uuid().nullable().optional(),
  targetProductId: z.string().uuid(),
  priority: z.number().int().min(0).max(1000).optional().default(100),
  isActive: z.boolean().optional().default(true),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
});

export type CreateMerchantRuleInput = z.infer<typeof createMerchantRuleSchema>;

export const createProductRelationSchema = z.object({
  sourceProductId: z.string().uuid(),
  targetProductId: z.string().uuid(),
  relationType: z.enum(["SIMILAR", "COMPLEMENTARY", "PROMOTIONAL"]),
  weight: z.number().min(0.1).max(5).optional().default(1.0),
});

export type CreateProductRelationInput = z.infer<typeof createProductRelationSchema>;

export const analyticsQuerySchema = z.object({
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  type: recTypeEnum.optional(),
});

export interface MerchantRecommendationRuleDto {
  id: string;
  recommendationType: RecommendationType | null;
  action: RecommendationRuleAction;
  sourceProductId: string | null;
  sourceProductName: string | null;
  targetProductId: string;
  targetProductName: string;
  priority: number;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  note: string | null;
  createdAt: string;
}

export interface MerchantProductRelationDto {
  id: string;
  sourceProductId: string;
  sourceProductName: string;
  targetProductId: string;
  targetProductName: string;
  relationType: ProductRelationType;
  weight: number;
  isMerchantCurated: boolean;
  createdAt: string;
}

export interface RecommendationAnalyticsDto {
  window: { from: string; to: string };
  summary: {
    impressions: number;
    clicks: number;
    ctr: number;
    attributedCartAdds: number;
    addToCartRate: number;
    attributedOrders: number;
    conversionRate: number;
    attributedRevenue: number;
    attributedAov: number;
    uniqueVisitors: number;
    revenuePerVisitor: number;
  };
  byType: Array<{
    type: RecommendationType;
    impressions: number;
    clicks: number;
    ctr: number;
    cartAdds: number;
    addToCartRate: number;
    attributedOrders: number;
    attributedRevenue: number;
  }>;
  topPairs: Array<{
    sourceProductId: string;
    sourceName: string;
    targetProductId: string;
    targetName: string;
    pairCount: number;
    support: number;
    confidence: number;
    lift: number;
    compositeScore: number;
  }>;
  disclaimer: string;
}

function safeRate(num: number, den: number): number {
  if (den <= 0) return 0;
  return Number((num / den).toFixed(4));
}

function safeMoney(val: number): number {
  return Number(val.toFixed(2));
}

export async function getMerchantRecommendationConfig(scope: StoreRecommendationScope) {
  return withTenantTx(scope, async (tx) => {
    const [configRow, settings, ruleCount, relationCount, popularityCount, coPurchaseCount] =
      await Promise.all([
        tx.recommendationConfig.findUnique({ where: { storeId: scope.storeId } }),
        loadStoreRecommendationSettings(tx, scope.storeId),
        tx.merchantRecommendationRule.count({
          where: { storeId: scope.storeId, isActive: true },
        }),
        tx.productRelation.count({ where: { storeId: scope.storeId } }),
        tx.productPopularity.count({
          where: { storeId: scope.storeId, windowDays: 30 },
        }),
        tx.productCoPurchase.count({ where: { storeId: scope.storeId } }),
      ]);

    return {
      settings,
      lastComputedAt: configRow?.lastComputedAt?.toISOString() ?? null,
      counts: {
        activeRules: ruleCount,
        relations: relationCount,
        popularityProducts: popularityCount,
        coPurchasePairs: coPurchaseCount,
      },
    };
  });
}

export async function updateMerchantRecommendationConfig(
  scope: StoreRecommendationScope,
  input: UpdateRecommendationConfigInput,
  actorUserId: string,
  ipAddress?: string | null,
) {
  return withTenantTx(scope, async (tx) => {
    const before = await tx.recommendationConfig.findUnique({
      where: { storeId: scope.storeId },
    });

    const uniqueTypes = input.enabledTypes
      ? Array.from(new Set(input.enabledTypes))
      : undefined;

    const updated = await tx.recommendationConfig.upsert({
      where: { storeId: scope.storeId },
      create: {
        tenantId: scope.tenantId,
        storeId: scope.storeId,
        enabledTypes: uniqueTypes ?? [...DEFAULT_RECOMMENDATION_SETTINGS.enabledTypes],
        maxItemsPerSection:
          input.maxItemsPerSection ?? DEFAULT_RECOMMENDATION_SETTINGS.maxItemsPerSection,
        lookbackDays: input.lookbackDays ?? DEFAULT_RECOMMENDATION_SETTINGS.lookbackDays,
        minPairCount: input.minPairCount ?? DEFAULT_RECOMMENDATION_SETTINGS.minPairCount,
        minSupport: String(input.minSupport ?? DEFAULT_RECOMMENDATION_SETTINGS.minSupport),
        minConfidence: String(input.minConfidence ?? DEFAULT_RECOMMENDATION_SETTINGS.minConfidence),
        minLift: String(input.minLift ?? DEFAULT_RECOMMENDATION_SETTINGS.minLift),
      },
      update: {
        ...(uniqueTypes !== undefined ? { enabledTypes: uniqueTypes } : {}),
        ...(input.maxItemsPerSection !== undefined
          ? { maxItemsPerSection: input.maxItemsPerSection }
          : {}),
        ...(input.lookbackDays !== undefined ? { lookbackDays: input.lookbackDays } : {}),
        ...(input.minPairCount !== undefined ? { minPairCount: input.minPairCount } : {}),
        ...(input.minSupport !== undefined ? { minSupport: String(input.minSupport) } : {}),
        ...(input.minConfidence !== undefined
          ? { minConfidence: String(input.minConfidence) }
          : {}),
        ...(input.minLift !== undefined ? { minLift: String(input.minLift) } : {}),
      },
    });

    await recordAuditLog(tx, {
      storeId: scope.storeId,
      actorUserId,
      action: "RECOMMENDATION_CONFIG_CHANGED",
      entityType: "RecommendationConfig",
      entityId: updated.id,
      beforeJson: before
        ? {
            enabledTypes: before.enabledTypes,
            maxItemsPerSection: before.maxItemsPerSection,
            lookbackDays: before.lookbackDays,
            minPairCount: before.minPairCount,
            minSupport: before.minSupport.toString(),
            minConfidence: before.minConfidence.toString(),
            minLift: before.minLift.toString(),
          }
        : null,
      afterJson: {
        enabledTypes: updated.enabledTypes,
        maxItemsPerSection: updated.maxItemsPerSection,
        lookbackDays: updated.lookbackDays,
        minPairCount: updated.minPairCount,
        minSupport: updated.minSupport.toString(),
        minConfidence: updated.minConfidence.toString(),
        minLift: updated.minLift.toString(),
      },
      ipAddress,
    });

    return {
      settings: await loadStoreRecommendationSettings(tx, scope.storeId),
      lastComputedAt: updated.lastComputedAt?.toISOString() ?? null,
    };
  });
}

export async function listMerchantRules(
  scope: StoreRecommendationScope,
): Promise<MerchantRecommendationRuleDto[]> {
  return withTenantTx(scope, async (tx) => {
    const rows = await tx.merchantRecommendationRule.findMany({
      where: { storeId: scope.storeId },
      include: {
        sourceProduct: { select: { name: true } },
        targetProduct: { select: { name: true } },
      },
      orderBy: [{ isActive: "desc" }, { priority: "asc" }, { createdAt: "desc" }],
    });

    return rows.map((r) => ({
      id: r.id,
      recommendationType: r.recommendationType,
      action: r.action,
      sourceProductId: r.sourceProductId,
      sourceProductName: r.sourceProduct?.name ?? null,
      targetProductId: r.targetProductId,
      targetProductName: r.targetProduct.name,
      priority: r.priority,
      isActive: r.isActive,
      startsAt: r.startsAt?.toISOString() ?? null,
      endsAt: r.endsAt?.toISOString() ?? null,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    }));
  });
}

export async function createMerchantRule(
  scope: StoreRecommendationScope,
  input: CreateMerchantRuleInput,
  actorUserId: string,
  ipAddress?: string | null,
): Promise<MerchantRecommendationRuleDto> {
  if (input.sourceProductId && input.sourceProductId === input.targetProductId) {
    throw validationError("Source product and target product cannot be the same");
  }
  if (input.startsAt && input.endsAt && new Date(input.endsAt) < new Date(input.startsAt)) {
    throw validationError("End date must be after start date");
  }

  return withTenantTx(scope, async (tx) => {
    const target = await tx.product.findFirst({
      where: { id: input.targetProductId, storeId: scope.storeId },
      select: { id: true, name: true },
    });
    if (!target) {
      throw notFoundError("Target product not found in this store");
    }

    let sourceName: string | null = null;
    if (input.sourceProductId) {
      const source = await tx.product.findFirst({
        where: { id: input.sourceProductId, storeId: scope.storeId },
        select: { id: true, name: true },
      });
      if (!source) {
        throw notFoundError("Source product not found in this store");
      }
      sourceName = source.name;
    }

    const created = await tx.merchantRecommendationRule.create({
      data: {
        tenantId: scope.tenantId,
        storeId: scope.storeId,
        recommendationType: input.recommendationType ?? null,
        action: input.action,
        sourceProductId: input.sourceProductId ?? null,
        targetProductId: input.targetProductId,
        priority: input.priority,
        isActive: input.isActive,
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
        note: input.note ?? null,
        createdByUserId: actorUserId,
      },
    });

    await recordAuditLog(tx, {
      storeId: scope.storeId,
      actorUserId,
      action: "RECOMMENDATION_CONFIG_CHANGED",
      entityType: "MerchantRecommendationRule",
      entityId: created.id,
      afterJson: {
        action: created.action,
        recommendationType: created.recommendationType,
        sourceProductId: created.sourceProductId,
        targetProductId: created.targetProductId,
        priority: created.priority,
      },
      ipAddress,
    });

    return {
      id: created.id,
      recommendationType: created.recommendationType,
      action: created.action,
      sourceProductId: created.sourceProductId,
      sourceProductName: sourceName,
      targetProductId: created.targetProductId,
      targetProductName: target.name,
      priority: created.priority,
      isActive: created.isActive,
      startsAt: created.startsAt?.toISOString() ?? null,
      endsAt: created.endsAt?.toISOString() ?? null,
      note: created.note,
      createdAt: created.createdAt.toISOString(),
    };
  });
}

export async function deleteMerchantRule(
  scope: StoreRecommendationScope,
  ruleId: string,
  actorUserId: string,
  ipAddress?: string | null,
): Promise<{ deletedId: string }> {
  return withTenantTx(scope, async (tx) => {
    const existing = await tx.merchantRecommendationRule.findFirst({
      where: { id: ruleId, storeId: scope.storeId },
    });
    if (!existing) {
      throw notFoundError("Recommendation rule not found");
    }
    await tx.merchantRecommendationRule.delete({ where: { id: existing.id } });
    await recordAuditLog(tx, {
      storeId: scope.storeId,
      actorUserId,
      action: "RECOMMENDATION_CONFIG_CHANGED",
      entityType: "MerchantRecommendationRule",
      entityId: existing.id,
      beforeJson: {
        action: existing.action,
        recommendationType: existing.recommendationType,
        targetProductId: existing.targetProductId,
      },
      reason: "Rule deleted",
      ipAddress,
    });
    return { deletedId: existing.id };
  });
}

export async function listMerchantRelations(
  scope: StoreRecommendationScope,
): Promise<MerchantProductRelationDto[]> {
  return withTenantTx(scope, async (tx) => {
    const rows = await tx.productRelation.findMany({
      where: { storeId: scope.storeId },
      include: {
        sourceProduct: { select: { name: true } },
        targetProduct: { select: { name: true } },
      },
      orderBy: [{ createdAt: "desc" }],
    });

    return rows.map((r) => ({
      id: r.id,
      sourceProductId: r.sourceProductId,
      sourceProductName: r.sourceProduct.name,
      targetProductId: r.targetProductId,
      targetProductName: r.targetProduct.name,
      relationType: r.relationType,
      weight: Number(r.weight.toString()),
      isMerchantCurated: r.isMerchantCurated,
      createdAt: r.createdAt.toISOString(),
    }));
  });
}

export async function createMerchantRelation(
  scope: StoreRecommendationScope,
  input: CreateProductRelationInput,
  actorUserId: string,
  ipAddress?: string | null,
): Promise<MerchantProductRelationDto> {
  if (input.sourceProductId === input.targetProductId) {
    throw validationError("Source product and target product cannot be the same");
  }

  return withTenantTx(scope, async (tx) => {
    const products = await tx.product.findMany({
      where: {
        id: { in: [input.sourceProductId, input.targetProductId] },
        storeId: scope.storeId,
      },
      select: { id: true, name: true },
    });
    const byId = new Map(products.map((p) => [p.id, p.name]));
    const sourceName = byId.get(input.sourceProductId);
    const targetName = byId.get(input.targetProductId);
    if (!sourceName || !targetName) {
      throw notFoundError("One or both products were not found in this store");
    }

    const row = await tx.productRelation.upsert({
      where: {
        storeId_sourceProductId_targetProductId_relationType: {
          storeId: scope.storeId,
          sourceProductId: input.sourceProductId,
          targetProductId: input.targetProductId,
          relationType: input.relationType,
        },
      },
      create: {
        tenantId: scope.tenantId,
        storeId: scope.storeId,
        sourceProductId: input.sourceProductId,
        targetProductId: input.targetProductId,
        relationType: input.relationType,
        weight: input.weight.toFixed(4),
        isMerchantCurated: true,
        createdByUserId: actorUserId,
      },
      update: {
        weight: input.weight.toFixed(4),
        isMerchantCurated: true,
      },
    });

    await recordAuditLog(tx, {
      storeId: scope.storeId,
      actorUserId,
      action: "RECOMMENDATION_CONFIG_CHANGED",
      entityType: "ProductRelation",
      entityId: row.id,
      afterJson: {
        sourceProductId: row.sourceProductId,
        targetProductId: row.targetProductId,
        relationType: row.relationType,
        weight: Number(row.weight.toString()),
      },
      ipAddress,
    });

    return {
      id: row.id,
      sourceProductId: row.sourceProductId,
      sourceProductName: sourceName,
      targetProductId: row.targetProductId,
      targetProductName: targetName,
      relationType: row.relationType,
      weight: Number(row.weight.toString()),
      isMerchantCurated: row.isMerchantCurated,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

export async function deleteMerchantRelation(
  scope: StoreRecommendationScope,
  relationId: string,
  actorUserId: string,
  ipAddress?: string | null,
): Promise<{ deletedId: string }> {
  return withTenantTx(scope, async (tx) => {
    const existing = await tx.productRelation.findFirst({
      where: { id: relationId, storeId: scope.storeId },
    });
    if (!existing) {
      throw notFoundError("Product relation not found");
    }
    await tx.productRelation.delete({ where: { id: existing.id } });
    await recordAuditLog(tx, {
      storeId: scope.storeId,
      actorUserId,
      action: "RECOMMENDATION_CONFIG_CHANGED",
      entityType: "ProductRelation",
      entityId: existing.id,
      beforeJson: {
        sourceProductId: existing.sourceProductId,
        targetProductId: existing.targetProductId,
        relationType: existing.relationType,
      },
      reason: "Relation deleted",
      ipAddress,
    });
    return { deletedId: existing.id };
  });
}

function resolveAnalyticsWindow(rawFrom?: string, rawTo?: string): { from: Date; to: Date } {
  const now = new Date();
  const parsedTo = rawTo && !Number.isNaN(Date.parse(rawTo)) ? new Date(rawTo) : now;
  const parsedFrom =
    rawFrom && !Number.isNaN(Date.parse(rawFrom))
      ? new Date(rawFrom)
      : new Date(parsedTo.getTime() - 30 * 24 * 60 * 60 * 1000);
  if (parsedFrom > parsedTo) {
    throw validationError("'from' date must be before or equal to 'to' date");
  }
  return { from: parsedFrom, to: parsedTo };
}

/**
 * Aggregated recommendation analytics strictly scoped to `scope.storeId`.
 * Never returns raw customer browsing histories, visitor IDs, or personal search logs.
 */
export async function getMerchantRecommendationAnalytics(
  scope: StoreRecommendationScope,
  query: { from?: string; to?: string; type?: RecommendationType },
): Promise<RecommendationAnalyticsDto> {
  const { from, to } = resolveAnalyticsWindow(query.from, query.to);

  return withTenantTx(scope, async (tx) => {
    const typeFilter = query.type ? { recommendationType: query.type } : {};

    const [impressionRows, eventRows, pairRows] = await Promise.all([
      tx.recommendationImpression.findMany({
        where: {
          storeId: scope.storeId,
          shownAt: { gte: from, lte: to },
          ...typeFilter,
        },
        select: {
          recommendationType: true,
          anonVisitorId: true,
          customerAccountId: true,
        },
      }),
      tx.productEvent.findMany({
        where: {
          storeId: scope.storeId,
          occurredAt: { gte: from, lte: to },
          eventType: {
            in: ["RECOMMENDATION_CLICKED", "ADDED_TO_CART", "PRODUCT_PURCHASED"],
          },
          ...typeFilter,
        },
        select: {
          eventType: true,
          recommendationType: true,
          productId: true,
          orderId: true,
          quantity: true,
          unitPrice: true,
          anonVisitorId: true,
          customerAccountId: true,
        },
      }),
      tx.productCoPurchase.findMany({
        where: { storeId: scope.storeId },
        include: {
          sourceProduct: { select: { name: true } },
          targetProduct: { select: { name: true } },
        },
        orderBy: [{ compositeScore: "desc" }, { pairCount: "desc" }],
        take: 40,
      }),
    ]);

    const buckets = new Map<
      RecommendationType,
      {
        impressions: number;
        clicks: number;
        cartAdds: number;
        orderIds: Set<string>;
        revenue: number;
      }
    >();

    for (const type of ALL_RECOMMENDATION_TYPES) {
      if (query.type && query.type !== type) continue;
      buckets.set(type, {
        impressions: 0,
        clicks: 0,
        cartAdds: 0,
        orderIds: new Set(),
        revenue: 0,
      });
    }

    const visitors = new Set<string>();
    const addVisitor = (custId: string | null, anonId: string | null) => {
      if (custId) visitors.add(`c:${custId}`);
      else if (anonId) visitors.add(`a:${anonId}`);
    };

    // Track (actor, product) clicks in-window to attribute purchase rows accurately
    const clickedActorProductTypes = new Map<string, RecommendationType>();
    const actorOf = (custId: string | null, anonId: string | null) =>
      custId ? `c:${custId}` : anonId ? `a:${anonId}` : null;

    for (const imp of impressionRows) {
      addVisitor(imp.customerAccountId, imp.anonVisitorId);
      const bucket = buckets.get(imp.recommendationType);
      if (bucket) bucket.impressions += 1;
    }

    const globalOrderIds = new Set<string>();
    let totalImpressions = impressionRows.length;
    let totalClicks = 0;
    let totalCartAdds = 0;
    let totalRevenue = 0;

    for (const ev of eventRows) {
      const actorKey = actorOf(ev.customerAccountId, ev.anonVisitorId);
      addVisitor(ev.customerAccountId, ev.anonVisitorId);
      if (ev.eventType === "RECOMMENDATION_CLICKED") {
        if (!ev.recommendationType) continue;
        totalClicks += 1;
        const b = buckets.get(ev.recommendationType);
        if (b) b.clicks += 1;
        if (ev.productId && actorKey) {
          clickedActorProductTypes.set(`${actorKey}::${ev.productId}`, ev.recommendationType);
        }
      } else if (ev.eventType === "ADDED_TO_CART" && ev.recommendationType) {
        totalCartAdds += 1;
        const b = buckets.get(ev.recommendationType);
        if (b) b.cartAdds += 1;
      } else if (ev.eventType === "PRODUCT_PURCHASED") {
        const attributedType =
          ev.recommendationType ??
          (ev.productId && actorKey
            ? clickedActorProductTypes.get(`${actorKey}::${ev.productId}`)
            : undefined);
        if (!attributedType) continue;
        if (query.type && query.type !== attributedType) continue;

        const qty = ev.quantity ? Number(ev.quantity.toString()) : 1;
        const unitPrice = ev.unitPrice ? Number(ev.unitPrice.toString()) : 0;
        const lineRev = Math.max(0, qty * unitPrice);

        totalRevenue += lineRev;
        const orderKey = ev.orderId ?? `line:${ev.productId ?? "x"}`;
        globalOrderIds.add(orderKey);

        const b = buckets.get(attributedType);
        if (b) {
          b.revenue += lineRev;
          b.orderIds.add(orderKey);
        }
      }
    }

    // Deduplicate symmetric co-purchase edges (A->B and B->A) keeping higher composite score
    const seenPairs = new Set<string>();
    const topPairs: RecommendationAnalyticsDto["topPairs"] = [];
    for (const p of pairRows) {
      const canonical =
        p.sourceProductId < p.targetProductId
          ? `${p.sourceProductId}::${p.targetProductId}`
          : `${p.targetProductId}::${p.sourceProductId}`;
      if (seenPairs.has(canonical)) continue;
      seenPairs.add(canonical);
      topPairs.push({
        sourceProductId: p.sourceProductId,
        sourceName: p.sourceProduct.name,
        targetProductId: p.targetProductId,
        targetName: p.targetProduct.name,
        pairCount: p.pairCount,
        support: Number(p.support.toString()),
        confidence: Number(p.confidence.toString()),
        lift: Number(p.lift.toString()),
        compositeScore: Number(p.compositeScore.toString()),
      });
      if (topPairs.length >= 20) break;
    }

    totalImpressions = Array.from(buckets.values()).reduce((s, b) => s + b.impressions, 0);
    const attributedOrders = globalOrderIds.size;
    const uniqueVisitors = visitors.size;

    return {
      window: { from: from.toISOString(), to: to.toISOString() },
      summary: {
        impressions: totalImpressions,
        clicks: totalClicks,
        ctr: safeRate(totalClicks, totalImpressions),
        attributedCartAdds: totalCartAdds,
        addToCartRate: safeRate(totalCartAdds, totalClicks),
        attributedOrders,
        conversionRate: safeRate(attributedOrders, totalClicks),
        attributedRevenue: safeMoney(totalRevenue),
        attributedAov: safeMoney(attributedOrders > 0 ? totalRevenue / attributedOrders : 0),
        uniqueVisitors,
        revenuePerVisitor: safeMoney(uniqueVisitors > 0 ? totalRevenue / uniqueVisitors : 0),
      },
      byType: Array.from(buckets.entries()).map(([type, b]) => ({
        type,
        impressions: b.impressions,
        clicks: b.clicks,
        ctr: safeRate(b.clicks, b.impressions),
        cartAdds: b.cartAdds,
        addToCartRate: safeRate(b.cartAdds, b.clicks),
        attributedOrders: b.orderIds.size,
        attributedRevenue: safeMoney(b.revenue),
      })),
      topPairs,
      disclaimer: ATTRIBUTION_DISCLAIMER,
    };
  });
}
