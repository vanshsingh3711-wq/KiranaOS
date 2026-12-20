"use client";

import type { RecommendationType } from "@/modules/recommendations/types";

export interface TrackEventInput {
  eventType:
    | "PRODUCT_VIEWED"
    | "PRODUCT_SEARCHED"
    | "RECOMMENDATION_CLICKED"
    | "ADDED_TO_CART"
    | "REMOVED_FROM_CART";
  clientEventId?: string;
  productId?: string;
  searchQuery?: string;
  recommendationType?: RecommendationType;
  algorithm?: string;
  sourceProductId?: string;
  impressionId?: string;
  position?: number;
  quantity?: number;
  unitPrice?: number;
}

export interface TrackImpressionInput {
  impressionGroupId: string;
  recommendationType: RecommendationType;
  algorithm: string;
  sourceProductId?: string;
  fallbackUsed?: boolean;
  items: Array<{
    productId: string;
    position: number;
    reasonCode: string;
  }>;
}

function makeClientEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Best-effort non-blocking telemetry sender. Never throws and never blocks
 * storefront navigation, cart updates, or checkout.
 */
export function sendRecommendationTelemetry(
  slug: string,
  payload: { events?: TrackEventInput[]; impressions?: TrackImpressionInput[] },
): void {
  if (typeof window === "undefined") return;
  if ((!payload.events || payload.events.length === 0) && (!payload.impressions || payload.impressions.length === 0)) {
    return;
  }

  const body = JSON.stringify({
    events: (payload.events ?? []).map((ev) => ({
      ...ev,
      clientEventId: ev.clientEventId ?? makeClientEventId(),
    })),
    impressions: payload.impressions ?? [],
  });

  try {
    void fetch(`/api/public/store/${encodeURIComponent(slug)}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Telemetry failures must never impact storefront UX
  }
}

export function trackProductViewed(slug: string, productId: string): void {
  sendRecommendationTelemetry(slug, {
    events: [{ eventType: "PRODUCT_VIEWED", productId }],
  });
}

export function trackProductSearched(slug: string, searchQuery: string): void {
  const trimmed = searchQuery.trim();
  if (trimmed.length < 2) return;
  sendRecommendationTelemetry(slug, {
    events: [{ eventType: "PRODUCT_SEARCHED", searchQuery: trimmed.slice(0, 120) }],
  });
}

export function trackRecommendationClicked(
  slug: string,
  params: {
    productId: string;
    recommendationType: RecommendationType;
    algorithm: string;
    sourceProductId?: string;
    impressionId?: string;
    position: number;
  },
): void {
  sendRecommendationTelemetry(slug, {
    events: [
      {
        eventType: "RECOMMENDATION_CLICKED",
        productId: params.productId,
        recommendationType: params.recommendationType,
        algorithm: params.algorithm,
        sourceProductId: params.sourceProductId,
        impressionId: params.impressionId,
        position: params.position,
      },
    ],
  });
}

export function trackCartMutationEvent(
  slug: string,
  params: {
    eventType: "ADDED_TO_CART" | "REMOVED_FROM_CART";
    productId: string;
    quantity?: number;
    unitPrice?: number;
    recommendationType?: RecommendationType;
    algorithm?: string;
    sourceProductId?: string;
    impressionId?: string;
    position?: number;
  },
): void {
  sendRecommendationTelemetry(slug, {
    events: [
      {
        eventType: params.eventType,
        productId: params.productId,
        quantity: params.quantity,
        unitPrice: params.unitPrice,
        recommendationType: params.recommendationType,
        algorithm: params.algorithm,
        sourceProductId: params.sourceProductId,
        impressionId: params.impressionId,
        position: params.position,
      },
    ],
  });
}
