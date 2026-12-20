import { z } from "zod";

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

export const openCashRegisterSchema = z.object({
  openingCash: nonNegativeMoney,
  businessDate: z.string().trim().optional(),
});

export const closeCashRegisterSchema = z.object({
  countedClosingCash: nonNegativeMoney,
  closingNotes: z.string().trim().max(500).optional().nullable(),
  allowHeldBills: z.boolean().optional().default(false),
});

export const ownerTransactionSchema = z.object({
  txType: z.enum(["OWNER_CAPITAL", "OWNER_DRAWING"]),
  paymentChannel: z.enum(["CASH", "UPI", "BANK_TRANSFER"]),
  amount: positiveMoney,
  referenceNumber: z.string().trim().max(64).optional().nullable(),
  txDate: z.string().trim().optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const cashbookQuerySchema = z.object({
  channel: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]).optional(),
  direction: z.enum(["IN", "OUT"]).optional(),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(30),
});

export type OpenCashRegisterInput = z.infer<typeof openCashRegisterSchema>;
export type CloseCashRegisterInput = z.infer<typeof closeCashRegisterSchema>;
export type OwnerTransactionInput = z.infer<typeof ownerTransactionSchema>;
export type CashbookQuery = z.infer<typeof cashbookQuerySchema>;
