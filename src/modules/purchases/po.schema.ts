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

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid(),
  expectedDate: z.string().trim().optional().nullable(),
  status: z.enum(["DRAFT", "ORDERED"]).optional().default("ORDERED"),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        unitId: z.string().uuid(),
        orderedQty: positiveQty,
        expectedUnitPrice: nonNegativeMoney,
      }),
    )
    .min(1, "Add at least one product line")
    .max(200),
});

export const updatePurchaseOrderStatusSchema = z.object({
  status: z.enum(["ORDERED", "CANCELLED"]),
});

export const listPurchaseOrdersQuerySchema = z.object({
  supplierId: z.string().uuid().optional(),
  status: z
    .enum(["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"])
    .optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type UpdatePurchaseOrderStatusInput = z.infer<typeof updatePurchaseOrderStatusSchema>;
export type ListPurchaseOrdersQuery = z.infer<typeof listPurchaseOrdersQuerySchema>;
