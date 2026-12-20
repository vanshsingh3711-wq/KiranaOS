import { describe, expect, it } from "vitest";
import {
  allocateProportional,
  formatFixedCost,
  formatFixedMoney,
  formatFixedQty,
  roundCost,
  roundMoney,
  roundQty,
  sumMoney,
} from "@/shared/decimal/money";

describe("shared/decimal/money", () => {
  it("rounds money with ROUND_HALF_UP to 2 decimal places", () => {
    expect(roundMoney("10.005").toFixed(2)).toBe("10.01");
    expect(roundMoney("10.004").toFixed(2)).toBe("10.00");
    expect(formatFixedMoney("1234.5")).toBe("1234.50");
  });

  it("preserves 6 decimal places for Moving WAC unit costs", () => {
    // ₹2,250 for 50 kg (50,000 g) = ₹0.045000 per g
    const wac = roundCost(2250 / 50000);
    expect(formatFixedCost(wac)).toBe("0.045000");
    expect(roundMoney(wac.times(500)).toFixed(2)).toBe("22.50");
  });

  it("rounds quantities to 3 decimal places", () => {
    expect(formatFixedQty(roundQty("1.2345"))).toBe("1.235");
  });

  it("sums monetary values without floating-point drift", () => {
    expect(sumMoney(["0.10", "0.20", "19.99"]).toFixed(2)).toBe("20.29");
  });

  it("allocates proportional freight/discounts with exact paise sum", () => {
    const shares = allocateProportional("100.00", ["1", "1", "1"]);
    expect(shares.map((s) => s.toFixed(2))).toEqual(["33.34", "33.33", "33.33"]);
    expect(sumMoney(shares).toFixed(2)).toBe("100.00");

    const weighted = allocateProportional("10.00", ["10", "80", "10"]);
    expect(weighted.map((s) => s.toFixed(2))).toEqual(["1.00", "8.00", "1.00"]);
    expect(sumMoney(weighted).toFixed(2)).toBe("10.00");
  });
});
