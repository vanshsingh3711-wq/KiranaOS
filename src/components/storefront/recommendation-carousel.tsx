"use client";

import * as React from "react";
import { Sparkles, TrendingUp } from "lucide-react";
import { StorefrontProductCard } from "@/components/storefront/storefront-product-card";
import { useStorefrontRecommendations } from "@/hooks/use-storefront-recommendations";
import {
  sendRecommendationTelemetry,
  trackCartMutationEvent,
  trackRecommendationClicked,
} from "@/lib/recommendation-tracker";
import type { StorefrontCartDto } from "@/modules/online-store/cart.service";
import type { RecommendationType } from "@/modules/recommendations/types";

export interface RecommendationCarouselProps {
  storeSlug: string;
  type: RecommendationType;
  titleOverride?: string;
  subtitle?: string;
  productId?: string;
  categoryId?: string;
  mode?: "bestsellers" | "trending";
  excludeCart?: boolean;
  limit?: number;
  enabled?: boolean;
  refreshKey?: string | number;
  onlineOrderingEnabled?: boolean;
  qtyByProduct?: Map<string, number>;
  onCartChange?: (cart: StorefrontCartDto) => void;
}

export function RecommendationCarousel({
  storeSlug,
  type,
  titleOverride,
  subtitle,
  productId,
  categoryId,
  mode,
  excludeCart = false,
  limit = 8,
  enabled = true,
  refreshKey = "",
  onlineOrderingEnabled = true,
  qtyByProduct,
  onCartChange,
}: RecommendationCarouselProps) {
  const { data, loading } = useStorefrontRecommendations({
    slug: storeSlug,
    type,
    productId,
    categoryId,
    mode,
    excludeCart,
    limit,
    enabled,
    refreshKey,
  });

  const sectionRef = React.useRef<HTMLElement | null>(null);
  const trackedGroupsRef = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    if (!data || data.items.length === 0) return;
    const groupId = data.impressionGroupId;
    if (trackedGroupsRef.current.has(groupId)) return;

    const sendImpression = () => {
      if (trackedGroupsRef.current.has(groupId)) return;
      trackedGroupsRef.current.add(groupId);
      sendRecommendationTelemetry(storeSlug, {
        impressions: [
          {
            impressionGroupId: groupId,
            recommendationType: data.type,
            algorithm: data.algorithm,
            sourceProductId: productId,
            fallbackUsed: data.fallbackUsed,
            items: data.items.map((item) => ({
              productId: item.product.id,
              position: item.position,
              reasonCode: item.reasonCode,
            })),
          },
        ],
      });
    };

    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      sendImpression();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          sendImpression();
          observer.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [data, storeSlug, productId]);

  if (!enabled) return null;

  if (loading && !data) {
    return (
      <section
        aria-label={titleOverride ?? "Loading recommendations"}
        className="space-y-3"
        data-testid={`rec-carousel-loading-${type}`}
      >
        <div className="h-5 w-44 animate-pulse rounded bg-slate-200/80" />
        <div className="flex gap-3 overflow-hidden">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-60 w-[172px] shrink-0 animate-pulse rounded-xl border border-border bg-white sm:w-[200px]"
            />
          ))}
        </div>
      </section>
    );
  }

  if (!data || data.items.length === 0) return null;

  const heading = titleOverride ?? data.label;
  const badgeText =
    mode === "trending" && !data.fallbackUsed
      ? "Trending"
      : data.fallbackUsed
        ? "Store Picks"
        : type === "BUY_AGAIN"
          ? "From Your Orders"
          : null;

  return (
    <section
      ref={sectionRef}
      className="space-y-3"
      data-testid={`rec-carousel-${type}`}
      aria-label={heading}
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {mode === "trending" && !data.fallbackUsed ? (
              <TrendingUp className="h-4 w-4 shrink-0 text-[#16B8A6]" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4 shrink-0 text-[#16B8A6]" aria-hidden="true" />
            )}
            <h2 className="truncate text-sm font-bold text-[#172B4D] sm:text-base">{heading}</h2>
            {badgeText ? (
              <span className="shrink-0 rounded-full border border-[#16B8A6]/30 bg-[#16B8A6]/10 px-2 py-0.5 text-[10px] font-semibold text-[#172B4D]">
                {badgeText}
              </span>
            ) : null}
          </div>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
      </div>

      <div className="flex w-full snap-x snap-mandatory gap-3 overflow-x-auto pb-2">
        {data.items.map((item) => (
          <div
            key={`${data.impressionGroupId}-${item.product.id}`}
            className="w-[172px] shrink-0 snap-start sm:w-[200px]"
          >
            <StorefrontProductCard
              storeSlug={storeSlug}
              product={item.product}
              onlineOrderingEnabled={onlineOrderingEnabled}
              cartLineQty={qtyByProduct?.get(item.product.id) ?? 0}
              onCartChange={onCartChange}
              reasonLabel={item.reasonLabel}
              onProductClick={() =>
                trackRecommendationClicked(storeSlug, {
                  productId: item.product.id,
                  recommendationType: data.type,
                  algorithm: item.algorithm,
                  sourceProductId: productId,
                  impressionId: data.impressionGroupId,
                  position: item.position,
                })
              }
              onCartMutated={(action, qty, unitPrice) =>
                trackCartMutationEvent(storeSlug, {
                  eventType: action,
                  productId: item.product.id,
                  quantity: qty,
                  unitPrice,
                  recommendationType: data.type,
                  algorithm: item.algorithm,
                  sourceProductId: productId,
                  impressionId: data.impressionGroupId,
                  position: item.position,
                })
              }
            />
          </div>
        ))}
      </div>
    </section>
  );
}
