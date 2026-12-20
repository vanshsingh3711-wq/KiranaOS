"use client";

import * as React from "react";
import type { PublicRecommendationResponseDto } from "@/modules/recommendations/candidate-generator";
import type { RecommendationType } from "@/modules/recommendations/types";

export interface UseStorefrontRecommendationsOptions {
  slug: string;
  type: RecommendationType;
  productId?: string;
  categoryId?: string;
  mode?: "bestsellers" | "trending";
  excludeCart?: boolean;
  limit?: number;
  enabled?: boolean;
  refreshKey?: string | number;
}

export function useStorefrontRecommendations(options: UseStorefrontRecommendationsOptions) {
  const {
    slug,
    type,
    productId,
    categoryId,
    mode,
    excludeCart = false,
    limit = 8,
    enabled = true,
    refreshKey = "",
  } = options;

  const qs = React.useMemo(() => {
    const params = new URLSearchParams();
    params.set("type", type);
    params.set("limit", String(limit));
    if (productId) params.set("productId", productId);
    if (categoryId) params.set("categoryId", categoryId);
    if (mode) params.set("mode", mode);
    if (excludeCart) params.set("excludeCart", "true");
    return params.toString();
  }, [type, limit, productId, categoryId, mode, excludeCart]);

  const requestKey = `${slug}|${qs}|${String(refreshKey)}`;
  const [result, setResult] = React.useState<{
    key: string;
    data: PublicRecommendationResponseDto | null;
  }>({ key: "", data: null });

  React.useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();

    fetch(`/api/public/store/${encodeURIComponent(slug)}/recommendations?${qs}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const json = (await res.json()) as {
          ok?: boolean;
          data?: PublicRecommendationResponseDto;
        };
        return json.ok && json.data ? json.data : null;
      })
      .then((payload) => {
        if (!controller.signal.aborted) {
          setResult({ key: requestKey, data: payload });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ key: requestKey, data: null });
        }
      });

    return () => controller.abort();
  }, [enabled, slug, qs, requestKey]);

  const isSettled = !enabled || result.key === requestKey;
  return {
    data: enabled && result.key === requestKey ? result.data : null,
    loading: !isSettled,
  };
}
