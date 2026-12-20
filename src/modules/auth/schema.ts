import { GstRegistrationType, LocaleCode } from "@prisma/client";
import { z } from "zod";
import { INDIAN_GSTIN_REGEX } from "@/modules/store/schema";

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Username must be at least 3 characters")
  .max(64, "Username must be at most 64 characters")
  .regex(/^[a-z0-9._-]+$/, "Username may contain only lowercase letters, numbers, ., _, and -");

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");

export const bootstrapOwnerSchema = z.object({
  businessName: z.string().trim().min(2).max(160),
  storeName: z.string().trim().min(2).max(160),
  phone: z
    .string()
    .trim()
    .max(32)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  address: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  gstRegistrationType: z.nativeEnum(GstRegistrationType).default("UNREGISTERED"),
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
  defaultLocale: z.nativeEnum(LocaleCode).default("en"),
  ownerName: z.string().trim().min(2).max(120),
  username: usernameSchema,
  password: passwordSchema,
});

export const optionalStoreCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .optional()
  .or(z.literal(""))
  .transform((v) => (v && v.length > 0 ? v : undefined))
  .refine((v) => v === undefined || /^[A-Z0-9_-]{2,32}$/.test(v), {
    message: "Store Code may contain only uppercase letters, numbers, - and _",
  });

export const optionalTenantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .optional()
  .or(z.literal(""))
  .transform((v) => (v && v.length > 0 ? v : undefined))
  .refine((v) => v === undefined || /^[a-z0-9-]{2,80}$/.test(v), {
    message: "Shop slug may contain only lowercase letters, numbers, and -",
  });

export const loginSchema = z.object({
  username: usernameSchema,
  password: z.string().min(1, "Password is required").max(128),
  storeCode: optionalStoreCodeSchema,
  tenantSlug: optionalTenantSlugSchema,
});

export const updatePreferencesSchema = z
  .object({
    preferredLocale: z.nativeEnum(LocaleCode).optional(),
    currentPassword: z.string().min(1).max(128).optional(),
    newPassword: passwordSchema.optional(),
  })
  .refine(
    (data) =>
      (data.currentPassword === undefined && data.newPassword === undefined) ||
      (data.currentPassword !== undefined && data.newPassword !== undefined),
    {
      message: "Both currentPassword and newPassword are required to change password",
    },
  );

export type BootstrapOwnerInput = z.infer<typeof bootstrapOwnerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;
