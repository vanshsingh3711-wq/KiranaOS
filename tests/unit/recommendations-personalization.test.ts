import { describe, expect, it } from "vitest";
import {
  computeDecayedEventWeight,
  scoreBuyAgainProducts,
} from "@/modules/recommendations/personalized.recommender";

describe("Recommendation Engine Phase 4 — Personalization & Buy Again (Unit)", () => {
  it("ranks a due-to-reorder staple above a recently purchased infrequent item using replenishment cadence", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const dayMs = 24 * 60 * 60 * 1000;

    const map = new Map<string, Date[]>([
      [
        "milk-every-3d",
        [
          new Date(now.getTime() - 9 * dayMs),
          new Date(now.getTime() - 6 * dayMs),
          new Date(now.getTime() - 3 * dayMs), // due RIGHT NOW!
        ],
      ],
      [
        "oil-once-old",
        [new Date(now.getTime() - 45 * dayMs)], // bought once 45 days ago
      ],
      [
        "rice-just-bought-1h-ago",
        [
          new Date(now.getTime() - 60 * dayMs),
          new Date(now.getTime() - 30 * dayMs),
          new Date(now.getTime() - 1 * 60 * 60 * 1000), // bought just 1h ago; 30d cycle not due yet
        ],
      ],
    ]);

    const ranked = scoreBuyAgainProducts(map, now);
    expect(ranked[0]?.productId).toBe("milk-every-3d");
    expect(ranked[0]?.urgencyScore).toBeGreaterThan(0.95);
    expect(ranked[0]?.score).toBeGreaterThan(ranked[1]?.score ?? 0);
    expect(ranked[ranked.length - 1]?.productId).toBe("oil-once-old");
  });

  it("applies exponential 10-day half-life decay and preserves negative cart-removal weights", () => {
    expect(computeDecayedEventWeight("PRODUCT_PURCHASED", 0, 10)).toBe(5);
    expect(computeDecayedEventWeight("PRODUCT_PURCHASED", 10, 10)).toBeCloseTo(2.5, 4);
    expect(computeDecayedEventWeight("ADDED_TO_CART", 20, 10)).toBeCloseTo(0.75, 4);
    expect(computeDecayedEventWeight("REMOVED_FROM_CART", 0, 10)).toBe(-1.5);
  });
});
