import { MeasurementType, TaxMode } from "@prisma/client";
import { z } from "zod";

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null));

const positiveDecimalInput = z.coerce
  .number()
  .finite()
  .gt(0, "Value must be greater than zero");

const nonNegativeDecimalInput = z.coerce
  .number()
  .finite()
  .min(0, "Value cannot be negative");

const nullablePositiveDecimalInput = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined) return null;
    if (typeof val === "string" && val.trim() === "") return null;
    return Number(val);
  })
  .refine((val) => val === null || (Number.isFinite(val) && val > 0), {
    message: "Value must be greater than zero",
  });

const nullableNonNegativeDecimalInput = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined) return null;
    if (typeof val === "string" && val.trim() === "") return null;
    return Number(val);
  })
  .refine((val) => val === null || (Number.isFinite(val) && val >= 0), {
    message: "Value cannot be negative",
  });

export const alternateUnitSchema = z.object({
  unitId: z.string().uuid(),
  factorToBase: positiveDecimalInput,
  unitBarcode: optionalTrimmed(64),
  unitMrp: nonNegativeDecimalInput.nullable().optional(),
  unitSellingPrice: nonNegativeDecimalInput.nullable().optional(),
});

export const createProductSchema = z.object({
  name: z.string().trim().min(2, "Product name must be at least 2 characters").max(180),
  brand: optionalTrimmed(100),
  categoryId: z.string().uuid("Valid category is required"),
  preferredSupplierId: z.string().uuid().nullable().optional(),
  searchAliases: optionalTrimmed(500),
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .max(64)
    .optional()
    .default("")
    .refine((v) => v === "" || v.length >= 2, {
      message: "SKU must be at least 2 characters (or leave blank to auto-generate)",
    }),
  barcode: optionalTrimmed(64),
  hsnCode: optionalTrimmed(16),
  baseUnitId: z.string().uuid(),
  defaultPurchaseUnitId: z.string().uuid(),
  purchaseToBaseFactor: positiveDecimalInput,
  defaultSaleUnitId: z.string().uuid(),
  saleToBaseFactor: positiveDecimalInput,
  purchasePrice: nonNegativeDecimalInput.default(0),
  mrp: nonNegativeDecimalInput,
  sellingPrice: nonNegativeDecimalInput,
  taxMode: z.nativeEnum(TaxMode).default("INCLUSIVE"),
  gstRate: nonNegativeDecimalInput.max(100).default(0),
  minStockLevel: nonNegativeDecimalInput.default(0),
  measurementType: z.nativeEnum(MeasurementType).optional(),
  isLoose: z.boolean().optional(),
  allowMixedDomainConversion: z.boolean().optional().default(false),
  trackBatches: z.boolean().default(false),
  trackExpiry: z.boolean().default(false),
  imageUrl: optionalTrimmed(500),
  onlineVisible: z.boolean().optional().default(true),
  onlineDescription: optionalTrimmed(1000),
  maxOrderQty: nullablePositiveDecimalInput,
  onlinePriceOverride: nullableNonNegativeDecimalInput,
  isActive: z.boolean().default(true),
  alternateUnits: z.array(alternateUnitSchema).max(10).optional().default([]),
});

export const updateProductSchema = createProductSchema;

export const listProductsQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  categoryId: z.string().uuid().optional(),
  isActive: z
    .enum(["true", "false", "all"])
    .optional()
    .default("true"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
