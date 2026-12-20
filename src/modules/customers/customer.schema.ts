import { z } from "zod";

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null));

const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

const nonNegativeDecimal = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) >= 0, {
    message: "Amount must be a zero or positive currency value",
  });

const positiveDecimal = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) > 0, {
    message: "Amount must be greater than zero",
  });

const nullableNonNegativeDecimal = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined || val === null) return null;
    const s = typeof val === "number" ? String(val) : val.trim();
    return s === "" ? null : s;
  })
  .refine(
    (val) => val === null || (/^\d+(\.\d{1,2})?$/.test(val) && Number(val) >= 0),
    { message: "Credit limit must be empty or a non-negative number" },
  );

export const createCustomerSchema = z.object({
  name: z.string().trim().min(2, "Customer name is required").max(180),
  phone: optionalTrimmed(32),
  address: optionalTrimmed(500),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null))
    .refine((val) => val === null || gstinRegex.test(val), {
      message: "Invalid 15-character GSTIN",
    }),
  creditLimit: nullableNonNegativeDecimal,
  paymentTermsDays: z.coerce.number().int().min(0).max(365).optional().default(15),
  openingBalance: nonNegativeDecimal.optional().default("0.00"),
  notes: optionalTrimmed(500),
  isActive: z.boolean().optional().default(true),
});

export const updateCustomerSchema = z.object({
  name: z.string().trim().min(2, "Customer name is required").max(180),
  phone: optionalTrimmed(32),
  address: optionalTrimmed(500),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null))
    .refine((val) => val === null || gstinRegex.test(val), {
      message: "Invalid 15-character GSTIN",
    }),
  creditLimit: nullableNonNegativeDecimal,
  paymentTermsDays: z.coerce.number().int().min(0).max(365).optional().default(15),
  notes: optionalTrimmed(500),
  isActive: z.boolean().optional().default(true),
});

export const listCustomersQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  hasBalance: z.enum(["true", "false"]).optional(),
  overdueOnly: z.enum(["true", "false"]).optional(),
  isActive: z.enum(["true", "false", "all"]).optional().default("true"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const customerLedgerQuerySchema = z.object({
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  format: z.enum(["json", "csv"]).optional().default("json"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(30),
});

export const recordCustomerPaymentSchema = z.object({
  saleId: z.string().uuid().optional().nullable(),
  amount: positiveDecimal,
  paymentMethod: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]),
  referenceNumber: optionalTrimmed(64),
  receivedDate: z.string().trim().optional(),
  notes: optionalTrimmed(500),
});

export const reverseCustomerPaymentSchema = z.object({
  reason: z.string().trim().min(2, "Reason is required").max(300),
});

export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
export type CustomerLedgerQuery = z.infer<typeof customerLedgerQuerySchema>;
export type RecordCustomerPaymentInput = z.infer<typeof recordCustomerPaymentSchema>;
export type ReverseCustomerPaymentInput = z.infer<typeof reverseCustomerPaymentSchema>;
