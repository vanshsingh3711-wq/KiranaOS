import { LocaleCode, UserRole } from "@prisma/client";
import { z } from "zod";
import { passwordSchema, usernameSchema } from "@/modules/auth/schema";

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null));

export const createStaffSchema = z.object({
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120),
  username: usernameSchema,
  password: passwordSchema,
  role: z.nativeEnum(UserRole),
  phone: optionalTrimmed(32),
  email: z
    .string()
    .trim()
    .max(160)
    .email("Invalid email format")
    .nullable()
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null)),
  maxDiscountPct: z.coerce.number().finite().min(0).max(100).default(0),
  preferredLocale: z.nativeEnum(LocaleCode).default("en"),
});

const optionalNullableUpdate = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      return v && v.length > 0 ? v : null;
    });

export const updateStaffSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    role: z.nativeEnum(UserRole).optional(),
    phone: optionalNullableUpdate(32),
    email: z
      .string()
      .trim()
      .max(160)
      .email("Invalid email format")
      .nullable()
      .optional()
      .or(z.literal(""))
      .transform((v) => {
        if (v === undefined) return undefined;
        return v && v.length > 0 ? v : null;
      }),
    maxDiscountPct: z.coerce.number().finite().min(0).max(100).optional(),
    isActive: z.boolean().optional(),
    preferredLocale: z.nativeEnum(LocaleCode).optional(),
    newPassword: passwordSchema.optional(),
    reason: z.string().trim().max(500).optional().nullable(),
  })
  .refine(
    (v) =>
      v.fullName !== undefined ||
      v.role !== undefined ||
      v.phone !== undefined ||
      v.email !== undefined ||
      v.maxDiscountPct !== undefined ||
      v.isActive !== undefined ||
      v.preferredLocale !== undefined ||
      v.newPassword !== undefined,
    { message: "Provide at least one field to update" },
  );

export const staffActivityQuerySchema = z.object({
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
});

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
export type StaffActivityQuery = z.infer<typeof staffActivityQuerySchema>;
