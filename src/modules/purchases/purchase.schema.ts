import { z } from "zod";

const positiveQty = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(\.\d{1,3})?$/.test(val) && Number(val) > 0, {
    message: "Quantity must be greater than zero",
  });

const nonNegativeMoney = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) >= 0, {
    message: "Amount must be zero or positive",
  });

const positiveMoney = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) > 0, {
    message: "Amount must be greater than zero",
  });

const optionalGstRate = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine(
    (val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) >= 0 && Number(val) <= 100,
    { message: "GST rate must be between 0 and 100" },
  );

export const createPurchaseSchema = z.object({
  supplierId: z.string().uuid(),
  purchaseOrderId: z.string().uuid().optional().nullable(),
  supplierInvoiceNo: z.string().trim().max(64).optional().nullable(),
  invoiceDate: z.string().trim().optional().nullable(),
  dueDate: z.string().trim().optional().nullable(),
  freightCharges: nonNegativeMoney.optional().default("0.00"),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        unitId: z.string().uuid(),
        unitQty: positiveQty,
        unitPrice: nonNegativeMoney,
        discountAmount: nonNegativeMoney.optional().default("0.00"),
        gstRate: optionalGstRate.optional(),
        batchNumber: z.string().trim().max(64).optional().nullable(),
        expiryDate: z.string().trim().max(32).optional().nullable(),
      }),
    )
    .min(1, "Add at least one purchase item")
    .max(200),
  initialPayment: z
    .object({
      amount: positiveMoney,
      paymentMethod: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE"]),
      referenceNumber: z.string().trim().max(64).optional().nullable(),
      notes: z.string().trim().max(300).optional().nullable(),
    })
    .optional()
    .nullable(),
});

export const listPurchasesQuerySchema = z.object({
  supplierId: z.string().uuid().optional(),
  status: z.enum(["COMPLETED", "PARTIALLY_RETURNED", "RETURNED", "VOIDED"]).optional(),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const createPurchaseReturnSchema = z.object({
  purchaseId: z.string().uuid(),
  settlementMode: z.enum(["REDUCE_PAYABLE", "CASH_REFUND", "BANK_REFUND"]),
  reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(500),
  items: z
    .array(
      z.object({
        purchaseItemId: z.string().uuid(),
        unitId: z.string().uuid().optional(),
        qty: positiveQty,
        batchId: z.string().uuid().optional().nullable(),
      }),
    )
    .min(1, "Select at least one item to return")
    .max(200),
});

export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;
export type ListPurchasesQuery = z.infer<typeof listPurchasesQuerySchema>;
export type CreatePurchaseReturnInput = z.infer<typeof createPurchaseReturnSchema>;
