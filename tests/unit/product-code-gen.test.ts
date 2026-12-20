import { describe, expect, it } from "vitest";
import {
  computeEan13CheckDigit,
  generateInternalBarcode,
  generateProductSku,
} from "@/modules/catalog/product-code-gen";

describe("product-code-gen", () => {
  it("computes valid GS1 EAN-13 check digits", () => {
    expect(computeEan13CheckDigit("400638133393")).toBe("1");
    expect(computeEan13CheckDigit("890105800012")).toBe("2");
  });

  it("generates unique 13-digit internal store barcodes with prefix 200", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const code = generateInternalBarcode();
      expect(code).toMatch(/^200\d{10}$/);
      expect(computeEan13CheckDigit(code.slice(0, 12))).toBe(code[12]);
      seen.add(code);
    }
    expect(seen.size).toBe(50);
  });

  it("generates compact uppercase SKUs from product names with fallback", () => {
    expect(generateProductSku("Toor Dal (Loose)")).toMatch(/^TOOR-DAL-[A-Z0-9]{4}$/);
    expect(generateProductSku("")).toMatch(/^ITEM-[A-Z0-9]{4}$/);
  });
});
