import { describe, expect, it } from "vitest";
import {
  buildValidatedProductUnits,
  convertFromBaseQty,
  convertToBaseQty,
  deriveEquivalentUnitPrice,
} from "@/modules/catalog/units";
import { DomainError } from "@/shared/errors/domain-error";

describe("modules/catalog/units conversion math", () => {
  it("converts purchase and sale units accurately to/from base units", () => {
    // 1.5 kg to grams
    expect(convertToBaseQty("1.5", "1000").toFixed(3)).toBe("1500.000");
    // 2 cartons of 24 pcs
    expect(convertToBaseQty("2", "24").toFixed(3)).toBe("48.000");
    // 250 ml to litres
    expect(convertFromBaseQty("250", "1000").toFixed(3)).toBe("0.250");
    // Derived price: ₹148 per 1000 g -> ₹74.00 per 500 g
    expect(deriveEquivalentUnitPrice("148.00", "1000", "500").toFixed(2)).toBe("74.00");
  });

  it("rejects negative quantities and non-positive conversion factors", () => {
    expect(() => convertToBaseQty("-1", "10")).toThrow(DomainError);
    expect(() => convertToBaseQty("1", "0")).toThrow(DomainError);
    expect(() => convertFromBaseQty("10", "-5")).toThrow(DomainError);
  });

  it("validates consistent primary and alternate unit conversions", () => {
    const units = buildValidatedProductUnits({
      baseUnitId: "u-pcs",
      defaultPurchaseUnitId: "u-ctn",
      purchaseToBaseFactor: 24,
      defaultSaleUnitId: "u-pcs",
      saleToBaseFactor: 1,
      primaryBarcode: "890100000001",
      alternateUnits: [
        {
          unitId: "u-box",
          factorToBase: 12,
          unitBarcode: "890100000002",
          unitSellingPrice: "115.00",
        },
      ],
    });
    expect(units).toHaveLength(3);
    expect(units.find((u) => u.unitId === "u-ctn")?.factorToBase.toFixed(6)).toBe("24.000000");

    // Same unit as base must have factor 1
    expect(() =>
      buildValidatedProductUnits({
        baseUnitId: "u-pcs",
        defaultPurchaseUnitId: "u-pcs",
        purchaseToBaseFactor: 2,
        defaultSaleUnitId: "u-pcs",
        saleToBaseFactor: 1,
      }),
    ).toThrow(DomainError);

    // Same purchase and sale unit must share conversion factor
    expect(() =>
      buildValidatedProductUnits({
        baseUnitId: "u-g",
        defaultPurchaseUnitId: "u-kg",
        purchaseToBaseFactor: 1000,
        defaultSaleUnitId: "u-kg",
        saleToBaseFactor: 500,
      }),
    ).toThrow(DomainError);

    // Duplicate barcode between primary and alternate unit rejected
    expect(() =>
      buildValidatedProductUnits({
        baseUnitId: "u-pcs",
        defaultPurchaseUnitId: "u-ctn",
        purchaseToBaseFactor: 24,
        defaultSaleUnitId: "u-pcs",
        saleToBaseFactor: 1,
        primaryBarcode: "890100000001",
        alternateUnits: [
          {
            unitId: "u-box",
            factorToBase: 12,
            unitBarcode: "890100000001",
          },
        ],
      }),
    ).toThrow(DomainError);
  });
});
