import { describe, expect, it } from "vitest";
import {
  createExpenseCategorySchema,
  createExpenseSchema,
  validateAttachmentRef,
  voidExpenseSchema,
} from "@/modules/expenses/expense.schema";
import {
  closeCashRegisterSchema,
  openCashRegisterSchema,
  ownerTransactionSchema,
} from "@/modules/cashbook/register.schema";

describe("Phase 7 validation & receipt attachment checks", () => {
  it("accepts valid receipt image/PDF base64 attachments and HTTPS/relative URLs", () => {
    expect(validateAttachmentRef(null)).toBeNull();
    expect(validateAttachmentRef("   ")).toBeNull();

    const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
    expect(validateAttachmentRef(tinyPng)).toBe(tinyPng);

    const tinyPdf = "data:application/pdf;base64,JVBERi0xLjQK";
    expect(validateAttachmentRef(tinyPdf)).toBe(tinyPdf);

    expect(validateAttachmentRef("https://cdn.example.com/receipt-123.jpg")).toBe(
      "https://cdn.example.com/receipt-123.jpg",
    );
    expect(validateAttachmentRef("/uploads/receipt-123.png")).toBe("/uploads/receipt-123.png");
  });

  it("rejects unsupported MIME data URLs (SVG/HTML) and oversized > 2 MB attachments", () => {
    expect(() => validateAttachmentRef("data:image/svg+xml;base64,PHN2Zz4=")).toThrow(
      /Unsupported attachment type/,
    );
    expect(() => validateAttachmentRef("data:text/html;base64,PGh0bWw+")).toThrow(
      /Unsupported attachment type/,
    );
    expect(() => validateAttachmentRef("ftp://invalid.example.com/r.png")).toThrow(
      /Invalid attachment reference/,
    );

    // ~2.25 MB of base64 chars -> > 2 MB decoded
    const oversizedBase64 = `data:image/jpeg;base64,${"A".repeat(3_000_000)}`;
    expect(() => validateAttachmentRef(oversizedBase64)).toThrow(/exceeds maximum allowed size/);
  });

  it("validates expense, category, void, register, and owner equity schemas", () => {
    const validExpense = createExpenseSchema.parse({
      categoryId: "11111111-1111-4111-8111-111111111111",
      amount: "450.50",
      paymentMethod: "UPI",
      payeeName: "MSEB",
    });
    expect(validExpense.amount).toBe("450.50");

    expect(() =>
      createExpenseSchema.parse({
        categoryId: "11111111-1111-4111-8111-111111111111",
        amount: "0.00",
        paymentMethod: "CASH",
      }),
    ).toThrow();

    expect(() => voidExpenseSchema.parse({ reason: "x" })).toThrow();

    const cat = createExpenseCategorySchema.parse({ name: "Tea & Snacks", code: "staff_tea" });
    expect(cat.code).toBe("STAFF_TEA");
    expect(cat.accountCode).toBe("6300");

    const openReg = openCashRegisterSchema.parse({ openingCash: 0 });
    expect(openReg.openingCash).toBe("0");

    const closeReg = closeCashRegisterSchema.parse({ countedClosingCash: "1250.00" });
    expect(closeReg.countedClosingCash).toBe("1250.00");

    const ownerTx = ownerTransactionSchema.parse({
      txType: "OWNER_DRAWING",
      paymentChannel: "CASH",
      amount: "500.00",
    });
    expect(ownerTx.txType).toBe("OWNER_DRAWING");
  });
});
