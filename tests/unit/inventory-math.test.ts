import { describe, expect, it } from "vitest";
import { parseExpiryDateOrNull } from "@/modules/inventory/batch.service";
import {
  createStockCountSchema,
  openingStockSchema,
  stockAdjustmentSchema,
} from "@/modules/inventory/inventory.schema";
import {
  allocateProportional,
  roundCost,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";

describe("Phase 3 Inventory math, expiry parsing, and validation schemas", () => {
  it("computes Moving Weighted Average Cost cleanly and zeroes out on final unit", () => {
    // Purchase 1: 10 units @ ₹25.00 = ₹250.00
    let onHand = roundQty(0);
    let assetVal = roundMoney(0);

    const in1Qty = roundQty(10);
    const in1Cost = roundMoney(in1Qty.times(25));
    onHand = roundQty(onHand.plus(in1Qty));
    assetVal = roundMoney(assetVal.plus(in1Cost));
    let wac = roundCost(assetVal.dividedBy(onHand));

    expect(onHand.toFixed(3)).toBe("10.000");
    expect(assetVal.toFixed(2)).toBe("250.00");
    expect(wac.toFixed(6)).toBe("25.000000");

    // Purchase 2: 5 units @ ₹31.00 = ₹155.00 -> Total 15 units = ₹405.00 -> WAC = ₹27.00
    const in2Qty = roundQty(5);
    const in2Cost = roundMoney(in2Qty.times(31));
    onHand = roundQty(onHand.plus(in2Qty));
    assetVal = roundMoney(assetVal.plus(in2Cost));
    wac = roundCost(assetVal.dividedBy(onHand));

    expect(onHand.toFixed(3)).toBe("15.000");
    expect(assetVal.toFixed(2)).toBe("405.00");
    expect(wac.toFixed(6)).toBe("27.000000");

    // Outward 7 units @ WAC ₹27 = ₹189.00, remaining 8 units = ₹216.00
    const out1Qty = roundQty(7);
    const out1Cost = roundMoney(out1Qty.times(wac));
    onHand = roundQty(onHand.minus(out1Qty));
    assetVal = roundMoney(assetVal.minus(out1Cost));
    wac = roundCost(assetVal.dividedBy(onHand));

    expect(onHand.toFixed(3)).toBe("8.000");
    expect(assetVal.toFixed(2)).toBe("216.00");

    // Final-unit deduction zeroes assetVal and WAC identically
    onHand = roundQty(onHand.minus(8));
    if (onHand.equals(0)) {
      assetVal = toDecimal(0);
      wac = toDecimal(0);
    }
    expect(onHand.toFixed(3)).toBe("0.000");
    expect(assetVal.toFixed(2)).toBe("0.00");
    expect(wac.toFixed(6)).toBe("0.000000");
  });

  it("allocates split-batch outward costs cleanly without losing a single paise", () => {
    const slices = allocateProportional("100.00", ["3.000", "3.000", "3.000"]);
    const sum = slices.reduce((acc, s) => roundMoney(acc.plus(s)), roundMoney(0));
    expect(sum.toFixed(2)).toBe("100.00");
    expect(slices.map((s) => s.toFixed(2))).toEqual(["33.34", "33.33", "33.33"]);
  });

  it("parses valid YYYY-MM-DD expiry dates and rejects invalid strings", () => {
    expect(parseExpiryDateOrNull(null)).toBeNull();
    expect(parseExpiryDateOrNull("")).toBeNull();
    const parsed = parseExpiryDateOrNull("2026-12-31");
    expect(parsed?.toISOString().slice(0, 10)).toBe("2026-12-31");
    expect(() => parseExpiryDateOrNull("31-12-2026")).toThrow();
  });

  it("validates inventory Zod schemas strictly", () => {
    const id = "11111111-1111-4111-8111-111111111111";

    expect(() =>
      openingStockSchema.parse({ productId: id, qty: 0, unitCost: 10 }),
    ).toThrow();

    expect(() =>
      stockAdjustmentSchema.parse({
        productId: id,
        movementType: "DAMAGE_WRITE_OFF",
        qty: 2,
        reason: "x", // < 3 chars
      }),
    ).toThrow();

    expect(() =>
      createStockCountSchema.parse({
        scopeType: "CATEGORY",
      }),
    ).toThrow();

    expect(() =>
      createStockCountSchema.parse({
        scopeType: "CUSTOM",
        productIds: [],
      }),
    ).toThrow();

    expect(
      createStockCountSchema.parse({
        scopeType: "FULL",
      }).scopeType,
    ).toBe("FULL");
  });
});
