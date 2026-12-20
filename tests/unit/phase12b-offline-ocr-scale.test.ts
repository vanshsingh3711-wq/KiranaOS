import { beforeEach, describe, expect, it } from "vitest";
import {
  clearMemoryOfflineStoreForTests,
  enqueueOfflineSale,
  listOfflineSales,
  syncOfflineSalesQueue,
  type OfflineSalePayload,
} from "@/modules/offline/pos-queue";
import {
  convertScaleKgToUnitQty,
  isWeightBasedUnitSymbol,
  parseWeightFrame,
} from "@/modules/pos/weighing-scale";
import { parseInvoiceTextDeterministically } from "@/modules/purchases/invoice-ocr.service";

const SAMPLE_PAYLOAD: OfflineSalePayload = {
  action: "COMPLETE",
  customerId: null,
  overrideCreditLimit: false,
  billDiscountAmount: "0.00",
  items: [
    {
      productId: "00000000-0000-0000-0000-000000000010",
      unitId: "00000000-0000-0000-0000-000000000020",
      unitQty: "2",
      unitPrice: "50.00",
      lineDiscountAmount: "0.00",
    },
  ],
  payments: [{ paymentMethod: "CASH", amount: "100.00" }],
  creditAmount: "0.00",
};

describe("Phase 12B Unit Tests — Offline Queue, Invoice Text Parser & Weighing Scale", () => {
  beforeEach(async () => {
    await clearMemoryOfflineStoreForTests();
  });

  it("handles offline FIFO replay, deterministic 4xx conflict quarantine, and network retry preservation", async () => {
    await enqueueOfflineSale({
      idempotencyKey: "key-ok-001",
      customerName: null,
      grandTotal: "100.00",
      payload: SAMPLE_PAYLOAD,
    });
    await enqueueOfflineSale({
      idempotencyKey: "key-conflict-002",
      customerName: "Ramesh",
      grandTotal: "500.00",
      payload: { ...SAMPLE_PAYLOAD, creditAmount: "500.00", payments: [] },
    });
    await enqueueOfflineSale({
      idempotencyKey: "key-net-003",
      customerName: null,
      grandTotal: "100.00",
      payload: SAMPLE_PAYLOAD,
    });

    const mockFetch: typeof fetch = async (_url, init) => {
      const headers = new Headers(init?.headers);
      const idemp = headers.get("Idempotency-Key");
      if (idemp === "key-ok-001") {
        return new Response(
          JSON.stringify({ ok: true, data: { id: "sale-1", invoiceNumber: "INV-001" } }),
          { status: 201 },
        );
      }
      if (idemp === "key-conflict-002") {
        return new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: "CREDIT_LIMIT_EXCEEDED",
              message: "Credit limit ₹200.00 exceeded",
            },
          }),
          { status: 409 },
        );
      }
      throw new TypeError("Failed to fetch");
    };

    const summary = await syncOfflineSalesQueue(mockFetch);
    expect(summary.syncedCount).toBe(1);
    expect(summary.conflictCount).toBe(1);
    expect(summary.pendingCount).toBe(1);

    const stored = await listOfflineSales();
    expect(stored.find((r) => r.idempotencyKey === "key-ok-001")?.status).toBe("SYNCED");
    expect(stored.find((r) => r.idempotencyKey === "key-ok-001")?.serverInvoiceNumber).toBe(
      "INV-001",
    );

    const conflictRec = stored.find((r) => r.idempotencyKey === "key-conflict-002")!;
    expect(conflictRec.status).toBe("CONFLICT");
    expect(conflictRec.conflictCode).toBe("CREDIT_LIMIT_EXCEEDED");
    expect(conflictRec.lastError).toContain("Credit limit");

    const pendingRec = stored.find((r) => r.idempotencyKey === "key-net-003")!;
    expect(pendingRec.status).toBe("PENDING_SYNC");
    expect(pendingRec.attempts).toBe(1);
  });

  it("parses Indian GST supplier invoice text and CSV lines deterministically", () => {
    const raw = `
      Supplier: Sahyadri Wholesalers
      GSTIN: 27ABCDE1234F1Z5
      Invoice No: INV-2026-991
      Date: 18/12/2026
      Amul Gold Milk 1L, 10, 62.50, 5
      1. Toor Dal Loose 5 kg 115.00 0%
    `;

    const parsed = parseInvoiceTextDeterministically(raw);
    expect(parsed.extractionMode).toBe("DETERMINISTIC_TEXT");
    expect(parsed.supplierName).toBe("Sahyadri Wholesalers");
    expect(parsed.supplierGstin).toBe("27ABCDE1234F1Z5");
    expect(parsed.invoiceNumber).toBe("INV-2026-991");
    expect(parsed.invoiceDate).toBe("2026-12-18");
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toEqual({
      rawDescription: "Amul Gold Milk 1L",
      qty: "10",
      unitPrice: "62.50",
      gstRate: "5.00",
    });
    expect(parsed.items[1]).toEqual({
      rawDescription: "Toor Dal Loose",
      qty: "5",
      unitPrice: "115.00",
      gstRate: "0.00",
    });
  });

  it("parses RS-232 serial weighing scale frames and converts kg/g units", () => {
    expect(parseWeightFrame("ST,GS,+  1.250 kg")).toEqual({
      weightKg: 1.25,
      rawText: "ST,GS,+  1.250 kg",
      stable: true,
    });
    expect(parseWeightFrame("US,GS,+ 0.750 kg")?.stable).toBe(false);
    expect(parseWeightFrame("500 g")?.weightKg).toBe(0.5);
    expect(parseWeightFrame("NO WEIGHT")).toBeNull();

    expect(isWeightBasedUnitSymbol("kg")).toBe(true);
    expect(isWeightBasedUnitSymbol("pcs")).toBe(false);
    expect(convertScaleKgToUnitQty(1.25, "kg")).toBe("1.250");
    expect(convertScaleKgToUnitQty(1.25, "g")).toBe("1250");
  });
});
