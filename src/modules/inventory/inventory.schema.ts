import { z } from "zod";

const uuidSchema = z.string().uuid("Invalid UUID");

const positiveDecimalField = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(\.\d{1,6})?$/.test(val) && Number(val) > 0, {
    message: "Must be a positive number",
  });

const nonNegativeDecimalField = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(\.\d{1,6})?$/.test(val) && Number(val) >= 0, {
    message: "Must be a zero or positive number",
  });

const nullableNonNegativeDecimalField = z
  .union([z.string(), z.number(), z.null()])
  .transform((val) => {
    if (val === null) return null;
    const str = typeof val === "number" ? String(val) : val.trim();
    return str === "" ? null : str;
  })
  .refine(
    (val) => val === null || (/^\d+(\.\d{1,3})?$/.test(val) && Number(val) >= 0),
    { message: "Counted quantity must be a zero or positive number (max 3 decimals)" },
  );

export const openingStockSchema = z.object({
  productId: uuidSchema,
  unitId: uuidSchema.optional(),
  qty: positiveDecimalField,
  unitCost: nonNegativeDecimalField,
  batchNumber: z.string().trim().max(64).optional().nullable(),
  expiryDate: z.string().trim().max(32).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const ADJUSTABLE_MOVEMENT_TYPES = [
  "DAMAGE_WRITE_OFF",
  "EXPIRY_WRITE_OFF",
  "ADJUSTMENT_IN",
  "ADJUSTMENT_OUT",
] as const;

export const stockAdjustmentSchema = z.object({
  productId: uuidSchema,
  movementType: z.enum(ADJUSTABLE_MOVEMENT_TYPES),
  unitId: uuidSchema.optional(),
  qty: positiveDecimalField,
  unitCost: nonNegativeDecimalField.optional(),
  batchId: uuidSchema.optional().nullable(),
  batchNumber: z.string().trim().max(64).optional().nullable(),
  expiryDate: z.string().trim().max(32).optional().nullable(),
  reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(500),
});

export const createStockCountSchema = z
  .object({
    scopeType: z.enum(["FULL", "CATEGORY", "CUSTOM"]),
    categoryId: uuidSchema.optional().nullable(),
    productIds: z.array(uuidSchema).max(500).optional(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.scopeType === "CATEGORY" && !val.categoryId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["categoryId"],
        message: "categoryId is required when scopeType is CATEGORY",
      });
    }
    if (val.scopeType === "CUSTOM" && (!val.productIds || val.productIds.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["productIds"],
        message: "At least one productId is required when scopeType is CUSTOM",
      });
    }
  });

export const saveStockCountItemsSchema = z.object({
  items: z
    .array(
      z.object({
        productId: uuidSchema,
        countedQty: nullableNonNegativeDecimalField,
        notes: z.string().trim().max(300).optional().nullable(),
      }),
    )
    .min(1, "Provide at least one counted item")
    .max(1000),
});

export const approveStockCountSchema = z
  .object({
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .optional()
  .default({});

export const balancesQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  categoryId: uuidSchema.optional(),
  lowStockOnly: z.enum(["true", "false"]).optional().default("false"),
  zeroOrOutOnly: z.enum(["true", "false"]).optional().default("false"),
  isActive: z.enum(["true", "false", "all"]).optional().default("true"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const movementsQuerySchema = z.object({
  productId: uuidSchema.optional(),
  movementType: z
    .enum([
      "OPENING_STOCK",
      "PURCHASE_IN",
      "PURCHASE_RETURN",
      "SALE_OUT",
      "SALE_RETURN",
      "SALE_CANCEL_REVERSAL",
      "ADJUSTMENT_IN",
      "ADJUSTMENT_OUT",
      "DAMAGE_WRITE_OFF",
      "EXPIRY_WRITE_OFF",
      "STOCK_COUNT_GAIN",
      "STOCK_COUNT_LOSS",
      "TRANSFER_OUT",
      "TRANSFER_IN",
    ])
    .optional(),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const batchesQuerySchema = z.object({
  productId: uuidSchema.optional(),
  search: z.string().trim().max(120).optional(),
  includeZero: z.enum(["true", "false"]).optional().default("false"),
  expiredOnly: z.enum(["true", "false"]).optional().default("false"),
  expiringWithinDays: z.coerce.number().int().min(1).max(365).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const stockCountsQuerySchema = z.object({
  status: z.enum(["DRAFT", "IN_PROGRESS", "RECONCILED", "CANCELLED"]).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(20),
});

export type OpeningStockInput = z.infer<typeof openingStockSchema>;
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>;
export type CreateStockCountInput = z.infer<typeof createStockCountSchema>;
export type SaveStockCountItemsInput = z.infer<typeof saveStockCountItemsSchema>;
export type BalancesQuery = z.infer<typeof balancesQuerySchema>;
export type MovementsQuery = z.infer<typeof movementsQuerySchema>;
export type BatchesQuery = z.infer<typeof batchesQuerySchema>;
export type StockCountsQuery = z.infer<typeof stockCountsQuerySchema>;
