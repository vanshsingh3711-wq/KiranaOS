import { GstRegistrationType, LocaleCode } from "@prisma/client";
import { z } from "zod";

export const INDIAN_GSTIN_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export const UPI_ID_REGEX = /^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z0-9]{2,}$/;

const optionalTrimmedString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null));

export const updateStoreSchema = z.object({
  name: z.string().trim().min(2, "Store name must be at least 2 characters").max(160),
  address: optionalTrimmedString(500),
  phone: optionalTrimmedString(32),
  email: z
    .string()
    .trim()
    .email("Invalid email address")
    .max(160)
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null)),
  upiId: z
    .string()
    .trim()
    .max(120)
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine((v) => v === null || UPI_ID_REGEX.test(v), {
      message: "Invalid UPI ID format (example: shreeganesh@okicici)",
    }),
  gstRegistrationType: z.nativeEnum(GstRegistrationType),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine((v) => v === null || INDIAN_GSTIN_REGEX.test(v), {
      message: "Invalid 15-character Indian GSTIN format",
    }),
  defaultLocale: z.nativeEnum(LocaleCode),
  receiptHeader: optionalTrimmedString(500),
  receiptFooter: optionalTrimmedString(500),
  allowNegativeStock: z.boolean(),
  autoSendWhatsAppBill: z.boolean().optional(),
  autoSendWhatsAppReceipt: z.boolean().optional(),
  expiryAlertDays: z.coerce.number().int().min(1).max(365),
  defaultMinStock: z.coerce
    .number()
    .min(0, "Minimum stock threshold cannot be negative")
    .max(1000000),
});

export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;
