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

export const saleLineInputSchema = z.object({
  productId: z.string().uuid(),
  unitId: z.string().uuid(),
  unitQty: positiveQty,
  unitPrice: nonNegativeMoney.optional(),
  lineDiscountAmount: nonNegativeMoney.optional().default("0.00"),
});

export const salePaymentInputSchema = z.object({
  paymentMethod: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]),
  amount: positiveMoney,
  referenceNumber: z.string().trim().max(64).optional().nullable(),
});

export const createSaleSchema = z.object({
  action: z.enum(["HOLD", "COMPLETE"]),
  customerId: z.string().uuid().optional().nullable(),
  overrideCreditLimit: z.boolean().optional().default(false),
  billDiscountAmount: nonNegativeMoney.optional().default("0.00"),
  applyRoundOff: z.boolean().optional().default(false),
  exchangeForReturnId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z.array(saleLineInputSchema).min(1, "Add at least one item to cart").max(200),
  payments: z.array(salePaymentInputSchema).optional().default([]),
  creditAmount: nonNegativeMoney.optional().default("0.00"),
});

export const completeHeldSaleSchema = z.object({
  customerId: z.string().uuid().optional().nullable(),
  overrideCreditLimit: z.boolean().optional().default(false),
  billDiscountAmount: nonNegativeMoney.optional().default("0.00"),
  applyRoundOff: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z.array(saleLineInputSchema).min(1).max(200).optional(),
  payments: z.array(salePaymentInputSchema).optional().default([]),
  creditAmount: nonNegativeMoney.optional().default("0.00"),
});

export const listSalesQuerySchema = z.object({
  status: z
    .enum(["HELD", "COMPLETED", "CANCELLED", "PARTIALLY_RETURNED", "RETURNED"])
    .optional(),
  customerId: z.string().uuid().optional(),
  cashierUserId: z.string().uuid().optional(),
  paymentMethod: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]).optional(),
  search: z.string().trim().max(120).optional(),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const voidSaleSchema = z.object({
  reason: z.string().trim().min(3, "Void reason must be at least 3 characters").max(500),
});

export const createSalesReturnSchema = z.object({
  originalSaleId: z.string().uuid(),
  refundMode: z.enum(["CASH", "UPI", "REDUCE_UDHAAR", "EXCHANGE_CREDIT"]),
  reason: z.string().trim().min(3, "Return reason must be at least 3 characters").max(500),
  items: z
    .array(
      z.object({
        saleItemId: z.string().uuid(),
        unitId: z.string().uuid().optional(),
        qty: positiveQty,
      }),
    )
    .min(1, "Select at least one item to return")
    .max(200),
});

export type CreateSaleInput = z.infer<typeof createSaleSchema>;
export type CompleteHeldSaleInput = z.infer<typeof completeHeldSaleSchema>;
export type ListSalesQuery = z.infer<typeof listSalesQuerySchema>;
export type VoidSaleInput = z.infer<typeof voidSaleSchema>;
export type CreateSalesReturnInput = z.infer<typeof createSalesReturnSchema>;
