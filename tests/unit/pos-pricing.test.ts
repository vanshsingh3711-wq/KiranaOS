import { describe, expect, it } from "vitest";
import { computePosSaleTotals, validateSaleTenderSplit } from "@/modules/pos/pricing";
import { roundMoney } from "@/shared/decimal/money";

describe("Phase 5 POS decimal-safe GST, Discount Allocation & Split-Payment engine", () => {
  it("splits GST-inclusive MRP accurately across 5%, 12%, 18%, and 28% rates in REGULAR mode", () => {
    const rates = ["5.00", "12.00", "18.00", "28.00"];

    for (const gstRate of rates) {
      const calc = computePosSaleTotals({
        gstRegistrationType: "REGULAR",
        billDiscountAmount: "0.00",
        lines: [
          {
            unitQty: "1",
            conversionFactor: "1",
            unitPrice: "100.00",
            lineDiscountAmount: "0.00",
            taxMode: "INCLUSIVE",
            gstRate,
          },
        ],
      });

      expect(calc.grandTotal.toFixed(2)).toBe("100.00");
      expect(calc.taxableAmount.plus(calc.taxAmount).toFixed(2)).toBe("100.00");
      expect(calc.taxAmount.greaterThan(0)).toBe(true);
    }
  });

  it("distributes bill discount across uneven lines with zero paise drift", () => {
    const calc = computePosSaleTotals({
      gstRegistrationType: "REGULAR",
      billDiscountAmount: "10.00",
      lines: [
        {
          unitQty: "1",
          conversionFactor: "1",
          unitPrice: "33.33",
          lineDiscountAmount: "0.00",
          taxMode: "EXCLUSIVE",
          gstRate: "18.00",
        },
        {
          unitQty: "1",
          conversionFactor: "1",
          unitPrice: "33.33",
          lineDiscountAmount: "0.00",
          taxMode: "EXCLUSIVE",
          gstRate: "18.00",
        },
        {
          unitQty: "1",
          conversionFactor: "1",
          unitPrice: "33.34",
          lineDiscountAmount: "0.00",
          taxMode: "EXCLUSIVE",
          gstRate: "18.00",
        },
      ],
    });

    // Net before bill discount = 100.00 -> after 10.00 discount = 90.00 taxable
    expect(calc.taxableAmount.toFixed(2)).toBe("90.00");
    const sumAllocatedBill = calc.lines.reduce(
      (acc, l) => roundMoney(acc.plus(l.allocatedBillDiscount)),
      roundMoney(0),
    );
    expect(sumAllocatedBill.toFixed(2)).toBe("10.00");
    expect(calc.taxableAmount.plus(calc.taxAmount).toFixed(2)).toBe(
      calc.grandTotal.toFixed(2),
    );
  });

  it("enforces 0% output GST under UNREGISTERED and COMPOSITION modes", () => {
    for (const mode of ["UNREGISTERED", "COMPOSITION"] as const) {
      const calc = computePosSaleTotals({
        gstRegistrationType: mode,
        billDiscountAmount: "0.00",
        lines: [
          {
            unitQty: "2",
            conversionFactor: "1",
            unitPrice: "50.00",
            lineDiscountAmount: "0.00",
            taxMode: "INCLUSIVE",
            gstRate: "18.00",
          },
        ],
      });

      expect(calc.taxAmount.toFixed(2)).toBe("0.00");
      expect(calc.taxableAmount.toFixed(2)).toBe("100.00");
      expect(calc.grandTotal.toFixed(2)).toBe("100.00");
    }
  });

  it("validates exact split-tender totals matching Grand Total", () => {
    expect(() =>
      validateSaleTenderSplit({
        grandTotal: "250.00",
        payments: [{ paymentMethod: "CASH", amount: "200.00" }],
        creditAmount: "40.00",
      }),
    ).toThrow();

    const ok = validateSaleTenderSplit({
      grandTotal: "250.00",
      payments: [
        { paymentMethod: "CASH", amount: "100.00" },
        { paymentMethod: "UPI", amount: "100.00", referenceNumber: "UTR123" },
      ],
      creditAmount: "50.00",
    });

    expect(ok.paidAmount.toFixed(2)).toBe("200.00");
    expect(ok.creditAmount.toFixed(2)).toBe("50.00");
  });
});
