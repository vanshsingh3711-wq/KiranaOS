import { describe, expect, it } from "vitest";
import {
  advanceWedgeScannerBuffer,
  buildInstantOneTapSalePayload,
  computeUdhaarSplit,
} from "@/modules/quick-entry/rush-helpers";
import type { QuickEntryProduct } from "@/modules/quick-entry/quick-entry.queries";

const SAMPLE_PRODUCT: QuickEntryProduct = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Parle-G Gold 100g",
  brand: "Parle",
  sku: "PARLE-10",
  barcode: "8901719123456",
  sellingPrice: "10.00",
  mrp: "10.00",
  taxMode: "INCLUSIVE",
  gstRate: "5.00",
  onHandQty: "40.000",
  baseUnitSymbol: "pcs",
  defaultSaleUnitId: "22222222-2222-4222-8222-222222222222",
  defaultPurchaseUnitId: "22222222-2222-4222-8222-222222222222",
  preferredSupplierId: null,
  trackBatches: false,
  trackExpiry: false,
  measurementType: "COUNT",
  isLoose: false,
  units: [
    {
      unitId: "22222222-2222-4222-8222-222222222222",
      symbol: "pcs",
      name: "Pieces",
      factorToBase: "1.000000",
      unitSellingPrice: "10.00",
    },
  ],
};

describe("Quick Entry Rush Mode helpers", () => {
  it("builds decimal-exact 1-Tap Instant Sale payload with qty multiplier", () => {
    const res = buildInstantOneTapSalePayload({
      product: SAMPLE_PRODUCT,
      qtyMultiplier: 3,
      paymentMethod: "UPI",
      gstRegistrationType: "REGULAR",
      customerId: null,
    });

    expect(res.grandTotal).toBe("30.00");
    expect(res.payload).toMatchObject({
      action: "COMPLETE",
      customerId: null,
      creditAmount: "0.00",
      payments: [{ paymentMethod: "UPI", amount: "30.00", referenceNumber: null }],
      items: [
        {
          productId: SAMPLE_PRODUCT.id,
          unitId: SAMPLE_PRODUCT.defaultSaleUnitId,
          unitQty: "3",
          unitPrice: "10.00",
        },
      ],
    });
  });

  it("accumulates rapid USB keyboard-wedge barcode bursts and ignores slow typing", () => {
    let buffer = "";
    let lastTime = 1000;
    const code = "89017191";

    for (const ch of code) {
      lastTime += 18; // ~18ms between wedge keystrokes
      const step = advanceWedgeScannerBuffer({
        currentBuffer: buffer,
        lastKeyTimeMs: lastTime - 18,
        nowMs: lastTime,
        key: ch,
        hasModifier: false,
      });
      buffer = step.nextBuffer;
      expect(step.scannedCode).toBeNull();
    }

    const done = advanceWedgeScannerBuffer({
      currentBuffer: buffer,
      lastKeyTimeMs: lastTime,
      nowMs: lastTime + 20,
      key: "Enter",
      hasModifier: false,
    });
    expect(done.scannedCode).toBe("89017191");

    // Slow manual single keypress > 90ms after previous resets buffer instead of scanning
    const slowEnter = advanceWedgeScannerBuffer({
      currentBuffer: "abc",
      lastKeyTimeMs: 1000,
      nowMs: 1400,
      key: "Enter",
      hasModifier: false,
    });
    expect(slowEnter.scannedCode).toBeNull();
  });

  it("computes decimal-safe Paid Now + Khata splits and guards invalid amounts", () => {
    expect(computeUdhaarSplit("500.00", "")).toEqual({
      ok: true,
      paidAmount: "0.00",
      creditAmount: "500.00",
    });

    expect(computeUdhaarSplit("500.00", "200")).toEqual({
      ok: true,
      paidAmount: "200.00",
      creditAmount: "300.00",
    });

    expect(computeUdhaarSplit("500.00", "500")).toEqual({
      ok: true,
      paidAmount: "500.00",
      creditAmount: "0.00",
    });

    const negative = computeUdhaarSplit("500.00", "-10");
    expect(negative.ok).toBe(false);

    const excess = computeUdhaarSplit("500.00", "600");
    expect(excess.ok).toBe(false);
    expect(excess.errorMessage).toContain("exceed");
  });
});
