import { z } from "zod";
import { validationError } from "@/shared/errors/domain-error";

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_DATA_URL_PREFIXES = [
  "data:image/jpeg;base64,",
  "data:image/png;base64,",
  "data:image/webp;base64,",
  "data:application/pdf;base64,",
];

export function validateAttachmentRef(raw: string | null | undefined): string | null {
  if (!raw || raw.trim() === "") {
    return null;
  }
  const val = raw.trim();

  if (val.startsWith("data:")) {
    const matchedPrefix = ALLOWED_DATA_URL_PREFIXES.find((p) => val.startsWith(p));
    if (!matchedPrefix) {
      throw validationError(
        "Unsupported attachment type. Only JPEG, PNG, WebP images or PDF receipts are allowed.",
      );
    }
    const base64Body = val.slice(matchedPrefix.length);
    const approxBytes = Math.floor((base64Body.length * 3) / 4);
    if (approxBytes > MAX_ATTACHMENT_BYTES) {
      throw validationError("Receipt attachment exceeds maximum allowed size of 2 MB");
    }
    return val;
  }

  if (val.startsWith("https://") || val.startsWith("http://") || val.startsWith("/")) {
    if (val.length > 500) {
      throw validationError("Attachment URL is too long");
    }
    return val;
  }

  throw validationError("Invalid attachment reference format");
}

const positiveMoney = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) > 0, {
    message: "Amount must be greater than zero",
  });

export const createExpenseCategorySchema = z.object({
  name: z.string().trim().min(2, "Category name is required").max(100),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,32}$/, "Code must be 2–32 uppercase alphanumeric characters")
    .optional(),
  accountCode: z.string().trim().max(16).optional().default("6300"),
});

export const createExpenseSchema = z.object({
  categoryId: z.string().uuid(),
  amount: positiveMoney,
  paymentMethod: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]),
  referenceNumber: z.string().trim().max(64).optional().nullable(),
  payeeName: z.string().trim().max(160).optional().nullable(),
  expenseDate: z.string().trim().optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  attachmentUrl: z.string().optional().nullable(),
});

export const listExpensesQuerySchema = z.object({
  categoryId: z.string().uuid().optional(),
  paymentMethod: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]).optional(),
  status: z.enum(["POSTED", "VOIDED", "all"]).optional().default("all"),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const voidExpenseSchema = z.object({
  reason: z.string().trim().min(3, "Void reason must be at least 3 characters").max(500),
});

export type CreateExpenseCategoryInput = z.infer<typeof createExpenseCategorySchema>;
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type ListExpensesQuery = z.infer<typeof listExpensesQuerySchema>;
