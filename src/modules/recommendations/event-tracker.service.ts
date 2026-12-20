import { createHash, randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { withTenantTx, type TenantDbScope } from "@/shared/db/tenant-tx";
import { rateLimitedError } from "@/shared/errors/domain-error";
import { ALL_RECOMMENDATION_TYPES } from "./config";

export const REC_VISITOR_COOKIE_NAME = "kirana_rec_vid";
const VISITOR_COOKIE_MAX_AGE_SEC = 90 * 24 * 60 * 60; // 90 days

const EVENT_RATE_WINDOW_MS = 60 * 1000;
const EVENT_RATE_MAX_REQUESTS = 120;
const eventRateBuckets = new Map<string, number[]>();

export function checkEventRateLimit(key: string): void {
  const now = Date.now();
  const cutoff = now - EVENT_RATE_WINDOW_MS;
  const recent = (eventRateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= EVENT_RATE_MAX_REQUESTS) {
    throw rateLimitedError("Too many analytics events. Please slow down.");
  }
  recent.push(now);
  eventRateBuckets.set(key, recent);
}

export function resetEventRateLimits(): void {
  eventRateBuckets.clear();
}

export function generateAnonVisitorId(): string {
  return randomBytes(18).toString("base64url");
}

export function hashAnonVisitorId(rawId: string): string {
  return createHash("sha256").update(rawId.trim()).digest("hex").slice(0, 32);
}

export function buildActorKey(params: {
  customerAccountId?: string | null;
  anonVisitorId?: string | null;
}): string | null {
  if (params.customerAccountId) {
    return `acct:${params.customerAccountId}`;
  }
  if (params.anonVisitorId) {
    return `anon:${hashAnonVisitorId(params.anonVisitorId)}`;
  }
  return null;
}

export function getOrCreateVisitorIdFromRequest(request: NextRequest): {
  rawVisitorId: string;
  isNew: boolean;
} {
  const existing = request.cookies.get(REC_VISITOR_COOKIE_NAME)?.value?.trim();
  if (existing && /^[A-Za-z0-9_-]{12,64}$/.test(existing)) {
    return { rawVisitorId: existing, isNew: false };
  }
  return { rawVisitorId: generateAnonVisitorId(), isNew: true };
}

export function setAnonVisitorCookie(response: NextResponse, rawVisitorId: string): void {
  const isSecure =
    process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE === "true";
  response.cookies.set(REC_VISITOR_COOKIE_NAME, rawVisitorId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: VISITOR_COOKIE_MAX_AGE_SEC,
    secure: isSecure,
  });
}

const recTypeEnum = z.enum(ALL_RECOMMENDATION_TYPES as [string, ...string[]]);

// Public beacons strictly forbid client-forged PRODUCT_PURCHASED events
const clientEventTypeEnum = z.enum([
  "PRODUCT_VIEWED",
  "PRODUCT_SEARCHED",
  "RECOMMENDATION_CLICKED",
  "ADDED_TO_CART",
  "REMOVED_FROM_CART",
]);

export const publicEventItemSchema = z.object({
  eventType: clientEventTypeEnum,
  clientEventId: z.string().trim().min(4).max(64).optional(),
  productId: z.string().uuid().optional(),
  searchQuery: z.string().trim().max(120).optional(),
  recommendationType: recTypeEnum.optional(),
  algorithm: z.string().trim().max(48).optional(),
  sourceProductId: z.string().uuid().optional(),
  impressionId: z.string().uuid().optional(),
  position: z.number().int().min(1).max(100).optional(),
  quantity: z.number().min(0.001).max(10000).optional(),
  unitPrice: z.number().min(0).max(1000000).optional(),
});

export const publicImpressionBatchSchema = z.object({
  impressionGroupId: z.string().uuid(),
  recommendationType: recTypeEnum,
  algorithm: z.string().trim().min(1).max(48),
  sourceProductId: z.string().uuid().optional(),
  fallbackUsed: z.boolean().optional().default(false),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        position: z.number().int().min(1).max(100),
        reasonCode: z.string().trim().min(1).max(48),
      }),
    )
    .min(1)
    .max(24),
});

export const trackEventsPayloadSchema = z.object({
  events: z.array(publicEventItemSchema).max(25).optional().default([]),
  impressions: z.array(publicImpressionBatchSchema).max(6).optional().default([]),
});

export type TrackEventsPayload = z.infer<typeof trackEventsPayloadSchema>;

export const EVENT_WEIGHT_MAP = {
  PRODUCT_PURCHASED: 5.0,
  ADDED_TO_CART: 3.0,
  RECOMMENDATION_CLICKED: 2.0,
  PRODUCT_SEARCHED: 1.5,
  PRODUCT_VIEWED: 1.0,
  REMOVED_FROM_CART: -1.5,
} as const;

export async function recordPublicStorefrontEvents(params: {
  slug: string;
  payload: TrackEventsPayload;
  customerAccountId?: string | null;
  anonVisitorId?: string | null;
}): Promise<{
  accepted: number;
  deduplicated: number;
  droppedCrossTenant: number;
  impressionsAccepted: number;
}> {
  const resolved = await resolvePublicStoreBySlug(params.slug);
  if (!resolved) {
    return { accepted: 0, deduplicated: 0, droppedCrossTenant: 0, impressionsAccepted: 0 };
  }

  const storedAnonHash = params.anonVisitorId ? hashAnonVisitorId(params.anonVisitorId) : null;
  const actorKey = buildActorKey({
    customerAccountId: params.customerAccountId,
    anonVisitorId: params.anonVisitorId,
  });

  // Collect every referenced productId to verify ownership in ONE query
  const referencedIds = new Set<string>();
  for (const ev of params.payload.events) {
    if (ev.productId) referencedIds.add(ev.productId);
    if (ev.sourceProductId) referencedIds.add(ev.sourceProductId);
  }
  for (const imp of params.payload.impressions) {
    if (imp.sourceProductId) referencedIds.add(imp.sourceProductId);
    for (const item of imp.items) referencedIds.add(item.productId);
  }

  return withTenantTx(
    { tenantId: resolved.tenantId, storeId: resolved.storeId },
    async (tx) => {
      const validProducts =
        referencedIds.size > 0
          ? await tx.product.findMany({
              where: {
                id: { in: Array.from(referencedIds) },
                tenantId: resolved.tenantId,
                storeId: resolved.storeId,
              },
              select: { id: true },
            })
          : [];
      const validSet = new Set(validProducts.map((p) => p.id));

      let accepted = 0;
      let deduplicated = 0;
      let droppedCrossTenant = 0;

      // Deduplicate against both existing DB rows and duplicates within the same batch
      const batchClientIds = Array.from(
        new Set(
          params.payload.events
            .map((ev) => ev.clientEventId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const existingClientIds = new Set<string>();
      if (batchClientIds.length > 0) {
        const existingRows = await tx.productEvent.findMany({
          where: {
            tenantId: resolved.tenantId,
            storeId: resolved.storeId,
            clientEventId: { in: batchClientIds },
          },
          select: { clientEventId: true },
        });
        for (const r of existingRows) {
          if (r.clientEventId) existingClientIds.add(r.clientEventId);
        }
      }

      const now = new Date();
      for (const ev of params.payload.events) {
        if (ev.productId && !validSet.has(ev.productId)) {
          droppedCrossTenant += 1;
          continue;
        }
        if (ev.clientEventId && existingClientIds.has(ev.clientEventId)) {
          deduplicated += 1;
          continue;
        }
        const safeSourceId =
          ev.sourceProductId && validSet.has(ev.sourceProductId) ? ev.sourceProductId : null;

        await tx.productEvent.create({
          data: {
            tenantId: resolved.tenantId,
            storeId: resolved.storeId,
            eventType: ev.eventType,
            clientEventId: ev.clientEventId ?? null,
            anonVisitorId: storedAnonHash,
            customerAccountId: params.customerAccountId ?? null,
            productId: ev.productId ?? null,
            searchQuery: ev.searchQuery ?? null,
            recommendationType: (ev.recommendationType as "SIMILAR_PRODUCTS") ?? null,
            algorithm: ev.algorithm ?? null,
            sourceProductId: safeSourceId,
            impressionId: ev.impressionId ?? null,
            position: ev.position ?? null,
            quantity: ev.quantity ?? null,
            unitPrice: ev.unitPrice ?? null,
            occurredAt: now,
          },
        });
        if (ev.clientEventId) {
          existingClientIds.add(ev.clientEventId);
        }
        accepted += 1;

        // Update compact interaction rollup when product & actor exist
        if (ev.productId && actorKey) {
          const weightDelta = EVENT_WEIGHT_MAP[ev.eventType];
          const existing = await tx.customerProductInteraction.findUnique({
            where: {
              storeId_actorKey_productId: {
                storeId: resolved.storeId,
                actorKey,
                productId: ev.productId,
              },
            },
          });
          const nextAffinity = Math.max(
            0,
            Math.min(100, Number(existing?.affinityScore.toString() ?? "0") + weightDelta),
          );
          await tx.customerProductInteraction.upsert({
            where: {
              storeId_actorKey_productId: {
                storeId: resolved.storeId,
                actorKey,
                productId: ev.productId,
              },
            },
            update: {
              viewCount: { increment: ev.eventType === "PRODUCT_VIEWED" ? 1 : 0 },
              cartAddCount: { increment: ev.eventType === "ADDED_TO_CART" ? 1 : 0 },
              cartRemoveCount: { increment: ev.eventType === "REMOVED_FROM_CART" ? 1 : 0 },
              recClickCount: { increment: ev.eventType === "RECOMMENDATION_CLICKED" ? 1 : 0 },
              affinityScore: Number(nextAffinity.toFixed(4)),
              lastInteractedAt: now,
            },
            create: {
              tenantId: resolved.tenantId,
              storeId: resolved.storeId,
              actorKey,
              customerAccountId: params.customerAccountId ?? null,
              productId: ev.productId,
              viewCount: ev.eventType === "PRODUCT_VIEWED" ? 1 : 0,
              cartAddCount: ev.eventType === "ADDED_TO_CART" ? 1 : 0,
              cartRemoveCount: ev.eventType === "REMOVED_FROM_CART" ? 1 : 0,
              recClickCount: ev.eventType === "RECOMMENDATION_CLICKED" ? 1 : 0,
              purchaseCount: 0,
              affinityScore: Number(Math.max(0, weightDelta).toFixed(4)),
              lastInteractedAt: now,
            },
          });
        }
      }

      let impressionsAccepted = 0;
      const impRows: Array<{
        tenantId: string;
        storeId: string;
        impressionGroupId: string;
        recommendationType: "SIMILAR_PRODUCTS";
        algorithm: string;
        reasonCode: string;
        productId: string;
        sourceProductId: string | null;
        position: number;
        anonVisitorId: string | null;
        customerAccountId: string | null;
        fallbackUsed: boolean;
        shownAt: Date;
      }> = [];

      for (const imp of params.payload.impressions) {
        const safeSourceId =
          imp.sourceProductId && validSet.has(imp.sourceProductId) ? imp.sourceProductId : null;
        for (const item of imp.items) {
          if (!validSet.has(item.productId)) {
            droppedCrossTenant += 1;
            continue;
          }
          impRows.push({
            tenantId: resolved.tenantId,
            storeId: resolved.storeId,
            impressionGroupId: imp.impressionGroupId,
            recommendationType: imp.recommendationType as "SIMILAR_PRODUCTS",
            algorithm: imp.algorithm,
            reasonCode: item.reasonCode,
            productId: item.productId,
            sourceProductId: safeSourceId,
            position: item.position,
            anonVisitorId: storedAnonHash,
            customerAccountId: params.customerAccountId ?? null,
            fallbackUsed: imp.fallbackUsed ?? false,
            shownAt: now,
          });
        }
      }

      if (impRows.length > 0) {
        await tx.recommendationImpression.createMany({ data: impRows });
        impressionsAccepted = impRows.length;
      }

      return { accepted, deduplicated, droppedCrossTenant, impressionsAccepted };
    },
  );
}

/**
 * Trusted server-side attribution hook recording `PRODUCT_PURCHASED` events after
 * order delivery/checkout confirmation. Uses deterministic `clientEventId` for idempotency.
 */
export async function recordServerPurchaseEvents(params: {
  tenantId: string;
  storeId: string;
  customerAccountId: string;
  orderId?: string | null;
  saleId?: string | null;
  items: ReadonlyArray<{ productId: string; quantity: number; unitPrice: number }>;
}): Promise<number> {
  const refPrefix = params.orderId ?? params.saleId ?? "";
  if (!refPrefix || params.items.length === 0) return 0;

  const actorKey = buildActorKey({ customerAccountId: params.customerAccountId });
  const now = new Date();

  return withTenantTx({ tenantId: params.tenantId, storeId: params.storeId }, async (tx) => {
    const candidateClientIds = params.items.map(
      (item) => `purch:${refPrefix.slice(0, 20)}:${item.productId.slice(0, 20)}`,
    );
    const existingRows = await tx.productEvent.findMany({
      where: {
        tenantId: params.tenantId,
        storeId: params.storeId,
        clientEventId: { in: candidateClientIds },
      },
      select: { clientEventId: true },
    });
    const existingSet = new Set(
      existingRows.map((r) => r.clientEventId).filter((v): v is string => Boolean(v)),
    );

    let created = 0;
    for (let i = 0; i < params.items.length; i += 1) {
      const item = params.items[i]!;
      const clientEventId = candidateClientIds[i]!;
      if (existingSet.has(clientEventId)) {
        continue;
      }
      await tx.productEvent.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          eventType: "PRODUCT_PURCHASED",
          clientEventId,
          customerAccountId: params.customerAccountId,
          productId: item.productId,
          orderId: params.orderId ?? null,
          saleId: params.saleId ?? null,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          occurredAt: now,
        },
      });
      existingSet.add(clientEventId);
      created += 1;

      if (actorKey) {
        const existing = await tx.customerProductInteraction.findUnique({
          where: {
            storeId_actorKey_productId: {
              storeId: params.storeId,
              actorKey,
              productId: item.productId,
            },
          },
        });
        const nextAffinity = Math.min(
          100,
          Number(existing?.affinityScore.toString() ?? "0") + EVENT_WEIGHT_MAP.PRODUCT_PURCHASED,
        );
        await tx.customerProductInteraction.upsert({
          where: {
            storeId_actorKey_productId: {
              storeId: params.storeId,
              actorKey,
              productId: item.productId,
            },
          },
          update: {
            purchaseCount: { increment: 1 },
            affinityScore: Number(nextAffinity.toFixed(4)),
            lastInteractedAt: now,
            lastPurchasedAt: now,
          },
          create: {
            tenantId: params.tenantId,
            storeId: params.storeId,
            actorKey,
            customerAccountId: params.customerAccountId,
            productId: item.productId,
            purchaseCount: 1,
            affinityScore: EVENT_WEIGHT_MAP.PRODUCT_PURCHASED,
            lastInteractedAt: now,
            lastPurchasedAt: now,
          },
        });
      }
    }
    return created;
  });
}

/**
 * Purges raw behavioral events and impressions older than `retentionDays` (default 90 days)
 * strictly inside the target tenant/store scope.
 */
export async function purgeExpiredRecommendationEvents(
  scope: TenantDbScope & { storeId: string },
  retentionDays = 90,
): Promise<{ deletedEvents: number; deletedImpressions: number }> {
  const safeDays = Math.max(7, Math.min(365, retentionDays));
  const cutoff = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);

  return withTenantTx(scope, async (tx) => {
    const [evRes, impRes] = await Promise.all([
      tx.productEvent.deleteMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          occurredAt: { lt: cutoff },
        },
      }),
      tx.recommendationImpression.deleteMany({
        where: {
          tenantId: scope.tenantId,
          storeId: scope.storeId,
          shownAt: { lt: cutoff },
        },
      }),
    ]);

    return {
      deletedEvents: evRes.count,
      deletedImpressions: impRes.count,
    };
  });
}
