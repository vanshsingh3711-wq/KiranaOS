import { describe, expect, it } from "vitest";
import { computePurchaseReceiptLines } from "@/modules/purchases/purchase.service";
import { createPurchaseReturnSchema } from "@/modules/purchases/purchase.schema";
import {
  createSupplierSchema,
  recordSupplierPaymentSchema,
} from "@/modules/suppliers/supplier.schema";

describe("Phase 4 Purchase WAC, Freight, GST Input vs Capitalization, and Validation", () => {
  it("claims GST ITC separately from Inventory Asset under REGULAR GST mode", () => {
    const result = computePurchaseReceiptLines({
      gstRegistrationType: "REGULAR",
      freightCharges: "50.00",
      lines: [
        {
          unitQty: "2",
          conversionFactor: "24", // 48 pcs
          unitPrice: "240.00",
          discountAmount: "0.00",
          gstRate: "5.00", // tax = 24.00
        },
        {
          unitQty: "1",
          conversionFactor: "10", // 10 pkts
          unitPrice: "120.00",
          discountAmount: "0.00",
          gstRate: "12.00", // tax = 14.40
        },
      ],
    });

    // Freight 50 split proportionally across 480 & 120 -> 40.00 & 10.00
    expect(result.subtotalTaxable.toFixed(2)).toBe("600.00");
    expect(result.totalTax.toFixed(2)).toBe("38.40");
    expect(result.freightCharges.toFixed(2)).toBe("50.00");
    expect(result.grandTotal.toFixed(2)).toBe("688.40");

    expect(result.lines[0]!.allocatedFreight.toFixed(2)).toBe("40.00");
    expect(result.lines[0]!.inventoryAssetCost.toFixed(2)).toBe("520.00"); // 480 + 40 (no GST)
    expect(result.lines[0]!.claimableInputTax.toFixed(2)).toBe("24.00");

    expect(result.lines[1]!.allocatedFreight.toFixed(2)).toBe("10.00");
    expect(result.lines[1]!.inventoryAssetCost.toFixed(2)).toBe("130.00"); // 120 + 10
    expect(result.lines[1]!.effectiveBaseUnitCost.toFixed(6)).toBe("13.000000");

    expect(result.totalInventoryAssetDebit.plus(result.totalInputGstDebit).toFixed(2)).toBe(
      result.grandTotal.toFixed(2),
    );
  });

  it("capitalizes GST into Inventory Asset cost under UNREGISTERED and COMPOSITION modes", () => {
    for (const mode of ["UNREGISTERED", "COMPOSITION"] as const) {
      const result = computePurchaseReceiptLines({
        gstRegistrationType: mode,
        freightCharges: "0.00",
        lines: [
          {
            unitQty: "1",
            conversionFactor: "10",
            unitPrice: "100.00",
            discountAmount: "0.00",
            gstRate: "18.00",
          },
        ],
      });

      expect(result.totalInputGstDebit.toFixed(2)).toBe("0.00");
      expect(result.totalInventoryAssetDebit.toFixed(2)).toBe("118.00");
      expect(result.lines[0]!.effectiveBaseUnitCost.toFixed(6)).toBe("11.800000");
    }
  });

  it("validates Indian GSTIN, supplier payment amounts, and return reasons", () => {
    expect(() =>
      createSupplierSchema.parse({ name: "Bad GSTIN Traders", gstin: "INVALID123" }),
    ).toThrow();

    expect(
      createSupplierSchema.parse({
        name: "Metro Distributors",
        gstin: "27aaacm1234f1z5",
        openingBalance: "1500.50",
      }).gstin,
    ).toBe("27AAACM1234F1Z5");

    expect(() =>
      recordSupplierPaymentSchema.parse({
        amount: "0.00",
        paymentMethod: "CASH",
      }),
    ).toThrow();

    expect(() =>
      createPurchaseReturnSchema.parse({
        purchaseId: "11111111-1111-4111-8111-111111111111",
        settlementMode: "REDUCE_PAYABLE",
        reason: "x",
        items: [],
      }),
    ).toThrow();
  });
});
