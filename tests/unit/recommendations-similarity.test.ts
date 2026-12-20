import { describe, expect, it } from "vitest";
import {
  computeContentSimilarity,
  extractContentFeatures,
  parsePackSizeFromText,
  rankSimilarProducts,
} from "@/modules/recommendations/content-based.recommender";
import { filterEligibleRecommendations } from "@/modules/recommendations/recommendation-filter";
import type {
  ProductContentInput,
  ProductEligibilityInfo,
} from "@/modules/recommendations/types";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const STORE_A = "22222222-2222-4222-8222-222222222222";
const TENANT_B = "33333333-3333-4333-8333-333333333333";
const STORE_B = "44444444-4444-4444-8444-444444444444";

function makeProduct(overrides: Partial<ProductContentInput> & { id: string; name: string }): ProductContentInput {
  return {
    tenantId: TENANT_A,
    storeId: STORE_A,
    brand: null,
    searchAliases: null,
    categoryId: "cat-staples",
    categoryParentId: null,
    measurementType: "COUNT",
    isLoose: false,
    effectivePrice: 28,
    baseUnitCode: "pcs",
    defaultSaleFactorToBase: 1,
    isActive: true,
    onlineVisible: true,
    availableBaseQty: 50,
    ...overrides,
  };
}

describe("Recommendation Engine Phase 1 — Content Similarity & Filtering (Unit)", () => {
  it("parses normalized pack sizes across mass, volume, and count without mixing domains", () => {
    expect(parsePackSizeFromText("Tata Salt Iodized 1kg", "COUNT", "pcs", 1)).toEqual({
      domain: "MASS",
      amountBase: 1000,
    });
    expect(parsePackSizeFromText("Parle-G Biscuit 500gm", "COUNT", "pcs", 1)).toEqual({
      domain: "MASS",
      amountBase: 500,
    });
    expect(parsePackSizeFromText("Fortune Oil 1L", "VOLUME", "ml", 1000)).toEqual({
      domain: "VOLUME",
      amountBase: 1000,
    });
    expect(parsePackSizeFromText("Amul Milk 500ml", "VOLUME", "ml", 500)).toEqual({
      domain: "VOLUME",
      amountBase: 500,
    });
    expect(parsePackSizeFromText("Soap Pack", "COUNT", "pcs", 4)).toEqual({
      domain: "COUNT",
      amountBase: 4,
    });
  });

  it("ranks competing salt brands and pack sizes above unrelated snacks, and handles Hinglish aliases", () => {
    const tataSalt1kg = makeProduct({
      id: "salt-tata-1kg",
      name: "Tata Salt Iodized 1kg",
      brand: "Tata",
      searchAliases: "namak, mith",
      categoryId: "cat-salt",
      categoryParentId: "cat-staples",
      effectivePrice: 28,
    });
    const aashirvaadSalt1kg = makeProduct({
      id: "salt-aash-1kg",
      name: "Aashirvaad Iodized Salt 1kg",
      brand: "Aashirvaad",
      searchAliases: "namak",
      categoryId: "cat-salt",
      categoryParentId: "cat-staples",
      effectivePrice: 26,
    });
    const tataSalt500g = makeProduct({
      id: "salt-tata-500g",
      name: "Tata Salt Iodized 500g",
      brand: "Tata",
      searchAliases: "namak",
      categoryId: "cat-salt",
      categoryParentId: "cat-staples",
      effectivePrice: 15,
    });
    const masalaSibling = makeProduct({
      id: "spice-haldi",
      name: "Turmeric Powder 200g",
      brand: "Everest",
      searchAliases: "haldi",
      categoryId: "cat-spices",
      categoryParentId: "cat-staples",
      effectivePrice: 55,
    });
    const chips = makeProduct({
      id: "chips-lays",
      name: "Lays Salted Chips 50g",
      brand: "Lays",
      categoryId: "cat-snacks",
      effectivePrice: 20,
    });
    const otherTenantSalt = makeProduct({
      id: "salt-other-tenant",
      tenantId: TENANT_B,
      storeId: STORE_B,
      name: "Tata Salt Iodized 1kg",
      brand: "Tata",
      searchAliases: "namak, mith",
      categoryId: "cat-salt",
      categoryParentId: "cat-staples",
      effectivePrice: 28,
    });
    const outOfStockSalt = makeProduct({
      id: "salt-oos",
      name: "Tata Salt Lite 1kg",
      brand: "Tata",
      categoryId: "cat-salt",
      categoryParentId: "cat-staples",
      availableBaseQty: 0,
    });

    const ranked = rankSimilarProducts({
      source: tataSalt1kg,
      pool: [
        tataSalt1kg,
        aashirvaadSalt1kg,
        tataSalt500g,
        masalaSibling,
        chips,
        otherTenantSalt,
        outOfStockSalt,
      ],
    });

    const ids = ranked.map((r) => r.productId);
    expect(ids).not.toContain("salt-tata-1kg"); // never self
    expect(ids).not.toContain("salt-other-tenant"); // tenant isolated
    expect(ids).not.toContain("salt-oos"); // out-of-stock excluded
    expect(ids.slice(0, 2)).toEqual(
      expect.arrayContaining(["salt-aash-1kg", "salt-tata-500g"]),
    );
    expect(ids).not.toContain("chips-lays");
  });

  it("handles orphan categories gracefully via price, measurement, and token proximity", () => {
    const a = extractContentFeatures(
      makeProduct({
        id: "p1",
        name: "Toor Dal Loose",
        searchAliases: "arhar dal",
        categoryId: "cat-orphan-1",
        measurementType: "MASS",
        isLoose: true,
        effectivePrice: 148,
        baseUnitCode: "g",
        defaultSaleFactorToBase: 1000,
      }),
    );
    const b = extractContentFeatures(
      makeProduct({
        id: "p2",
        name: "Moong Dal Loose",
        searchAliases: "yellow dal",
        categoryId: "cat-orphan-2",
        measurementType: "MASS",
        isLoose: true,
        effectivePrice: 124,
        baseUnitCode: "g",
        defaultSaleFactorToBase: 1000,
      }),
    );
    const sim = computeContentSimilarity(a, b);
    expect(sim.score).toBeGreaterThan(0.25);
    expect(sim.breakdown.category).toBe(0);
    expect(sim.breakdown.measurement).toBe(1);
    expect(sim.breakdown.tokens).toBeGreaterThan(0);
  });

  it("enforces stock, visibility, cart exclusion, merchant exclusions, pins, and diversity caps", () => {
    const makeElig = (id: string, overrides?: Partial<ProductEligibilityInfo>): ProductEligibilityInfo => ({
      id,
      tenantId: TENANT_A,
      storeId: STORE_A,
      categoryId: "cat-1",
      brand: "BrandA",
      isActive: true,
      onlineVisible: true,
      availableBaseQty: 10,
      ...overrides,
    });

    const eligibilityById = new Map<string, ProductEligibilityInfo>([
      ["p-in-cart", makeElig("p-in-cart")],
      ["p-excluded", makeElig("p-excluded")],
      ["p-pin-oos", makeElig("p-pin-oos", { availableBaseQty: 0 })],
      ["p-pin-ok", makeElig("p-pin-ok", { categoryId: "cat-pin" })],
      ["p-hidden", makeElig("p-hidden", { onlineVisible: false })],
      ["p-cross-tenant", makeElig("p-cross-tenant", { tenantId: TENANT_B, storeId: STORE_B })],
      ["p-cat1-a", makeElig("p-cat1-a", { categoryId: "cat-1" })],
      ["p-cat1-b", makeElig("p-cat1-b", { categoryId: "cat-1" })],
      ["p-cat1-c", makeElig("p-cat1-c", { categoryId: "cat-1" })],
      ["p-cat2-a", makeElig("p-cat2-a", { categoryId: "cat-2" })],
    ]);

    const filtered = filterEligibleRecommendations({
      tenantId: TENANT_A,
      storeId: STORE_A,
      recommendationType: "SIMILAR_PRODUCTS",
      sourceProductId: "p-self",
      excludeProductIds: ["p-in-cart"],
      eligibilityById,
      maxPerCategory: 2,
      limit: 4,
      rules: [
        {
          id: "r1",
          recommendationType: "SIMILAR_PRODUCTS",
          action: "EXCLUDE",
          sourceProductId: null,
          targetProductId: "p-excluded",
          priority: 1,
          isActive: true,
          startsAt: null,
          endsAt: null,
        },
        {
          id: "r2",
          recommendationType: "SIMILAR_PRODUCTS",
          action: "PIN",
          sourceProductId: null,
          targetProductId: "p-pin-oos",
          priority: 1,
          isActive: true,
          startsAt: null,
          endsAt: null,
        },
        {
          id: "r3",
          recommendationType: "SIMILAR_PRODUCTS",
          action: "PIN",
          sourceProductId: null,
          targetProductId: "p-pin-ok",
          priority: 2,
          isActive: true,
          startsAt: null,
          endsAt: null,
        },
      ],
      candidates: [
        { productId: "p-in-cart", score: 0.99, algorithm: "a", reasonCode: "x", reasonLabel: "x", categoryId: "cat-1", brand: null },
        { productId: "p-excluded", score: 0.98, algorithm: "a", reasonCode: "x", reasonLabel: "x", categoryId: "cat-1", brand: null },
        { productId: "p-hidden", score: 0.97, algorithm: "a", reasonCode: "x", reasonLabel: "x", categoryId: "cat-1", brand: null },
        { productId: "p-cross-tenant", score: 0.96, algorithm: "a", reasonCode: "x", reasonLabel: "x", categoryId: "cat-1", brand: null },
        { productId: "p-cat1-a", score: 0.90, algorithm: "a", reasonCode: "x", reasonLabel: "x", categoryId: "cat-1", brand: null },
        { productId: "p-cat1-b", score: 0.85, algorithm: "a", reasonCode: "x", reasonLabel: "x", categoryId: "cat-1", brand: null },
        { productId: "p-cat1-c", score: 0.80, algorithm: "a", reasonCode: "x", reasonLabel: "x", categoryId: "cat-1", brand: null },
        { productId: "p-cat2-a", score: 0.70, algorithm: "a", reasonCode: "x", reasonLabel: "x", categoryId: "cat-2", brand: null },
      ],
    });

    expect(filtered.map((f) => f.productId)).toEqual([
      "p-pin-ok", // pinned eligible item leads
      "p-cat1-a", // cat-1 #1
      "p-cat1-b", // cat-1 #2
      "p-cat2-a", // diversity cap promotes cat-2 before cat-1 #3
    ]);
    expect(filtered[0]?.reasonCode).toBe("MERCHANT_PIN");
  });
});
