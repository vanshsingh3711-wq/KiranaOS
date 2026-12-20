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

const optionalGstin = z
  .string()
  .trim()
  .toUpperCase()
  .optional()
  .nullable()
  .transform((val) => (val && val.length > 0 ? val : null))
  .refine((val) => val === null || gstinRegex.test(val), {
    message: "Invalid 15-character Indian GSTIN format",
  });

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

export const createSupplierSchema = z.object({
  name: z.string().trim().min(2, "Supplier name is required").max(180),
  contactPerson: optionalTrimmed(120),
  phone: optionalTrimmed(32),
  email: z
    .string()
    .trim()
    .email("Invalid email")
    .max(160)
    .optional()
    .nullable()
    .or(z.literal("").transform(() => null)),
  address: optionalTrimmed(500),
  gstin: optionalGstin,
  defaultPaymentTermsDays: z.coerce.number().int().min(0).max(365).optional().default(0),
  openingBalance: nonNegativeDecimal.optional().default("0.00"),
  notes: optionalTrimmed(500),
  isActive: z.boolean().optional().default(true),
});

export const updateSupplierSchema = z.object({
  name: z.string().trim().min(2, "Supplier name is required").max(180),
  contactPerson: optionalTrimmed(120),
  phone: optionalTrimmed(32),
  email: z
    .string()
    .trim()
    .email("Invalid email")
    .max(160)
    .optional()
    .nullable()
    .or(z.literal("").transform(() => null)),
  address: optionalTrimmed(500),
  gstin: optionalGstin,
  defaultPaymentTermsDays: z.coerce.number().int().min(0).max(365).optional().default(0),
  notes: optionalTrimmed(500),
  isActive: z.boolean().optional().default(true),
});

export const listSuppliersQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  hasBalance: z.enum(["true", "false"]).optional(),
  isActive: z.enum(["true", "false", "all"]).optional().default("true"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const supplierLedgerQuerySchema = z.object({
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(30),
});

export const recordSupplierPaymentSchema = z.object({
  purchaseId: z.string().uuid().optional().nullable(),
  amount: positiveDecimal,
  paymentMethod: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE"]),
  referenceNumber: optionalTrimmed(64),
  paymentDate: z.string().trim().optional(),
  notes: optionalTrimmed(500),
});

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;
export type ListSuppliersQuery = z.infer<typeof listSuppliersQuerySchema>;
export type SupplierLedgerQuery = z.infer<typeof supplierLedgerQuerySchema>;
export type RecordSupplierPaymentInput = z.infer<typeof recordSupplierPaymentSchema>;
