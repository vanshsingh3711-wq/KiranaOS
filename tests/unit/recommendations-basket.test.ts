import { describe, expect, it } from "vitest";
import {
  computeCoPurchaseRules,
  scoreBasketComplements,
} from "@/modules/recommendations/association.recommender";

describe("Recommendation Engine Phase 3 — Market Basket Analysis (Unit)", () => {
  it("computes exact support, confidence, lift, and filters unreliable pairs below thresholds", () => {
    // 10 total baskets:
    // Tea + Sugar + Biscuit appear together in 3 baskets
    // Tea alone in 1 basket; Sugar alone in 1 basket; Soap + Paste in 1 noisy basket; 4 filler baskets
    const baskets = [
      ["tea", "sugar", "biscuit"],
      ["tea", "sugar", "biscuit"],
      ["tea", "sugar", "biscuit"],
      ["tea"],
      ["sugar"],
      ["soap", "paste"], // noisy 1-off pair -> MUST be filtered out!
      ["oil"],
      ["rice"],
      ["dal"],
      ["salt"],
    ];

    const rules = computeCoPurchaseRules(baskets, {
      minPairCount: 2,
      minSupport: 0.2,
      minConfidence: 0.5,
      minLift: 1.1,
    });

    const teaToBiscuit = rules.find(
      (r) => r.sourceProductId === "tea" && r.targetProductId === "biscuit",
    )!;
    expect(teaToBiscuit).toBeDefined();
    expect(teaToBiscuit.pairCount).toBe(3);
    expect(teaToBiscuit.support).toBeCloseTo(0.3, 5); // 3/10
    expect(teaToBiscuit.confidence).toBeCloseTo(0.75, 5); // 3/4
    expect(teaToBiscuit.lift).toBeCloseTo(2.5, 4); // (3 * 10) / (4 * 3)

    // Noisy 1-off soap+paste pair excluded
    expect(rules.find((r) => r.sourceProductId === "soap")).toBeUndefined();
  });

  it("rewards multi-anchor basket matches (bread + butter -> jam) and excludes items already in cart", () => {
    const scored = scoreBasketComplements(
      ["bread", "butter"],
      [
        { sourceProductId: "bread", targetProductId: "jam", compositeScore: 0.65, pairCount: 4 },
        { sourceProductId: "butter", targetProductId: "jam", compositeScore: 0.60, pairCount: 3 },
        { sourceProductId: "bread", targetProductId: "butter", compositeScore: 0.90, pairCount: 8 }, // already in cart -> excluded!
        { sourceProductId: "bread", targetProductId: "eggs", compositeScore: 0.66, pairCount: 4 }, // single anchor only
      ],
    );

    const ids = scored.map((s) => s.productId);
    expect(ids).not.toContain("butter");
    expect(ids).not.toContain("bread");
    // jam (0.65 + 0.15*0.60 = 0.74) beats single-anchor eggs (0.66)!
    expect(ids[0]).toBe("jam");
    expect(scored[0]?.matchedAnchorCount).toBe(2);
    expect(scored[0]?.score).toBeCloseTo(0.74, 4);
  });
});
