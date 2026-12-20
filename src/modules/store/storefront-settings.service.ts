import { Prisma } from "@prisma/client";
import { z } from "zod";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { RESERVED_STOREFRONT_SLUGS, SLUG_REGEX } from "@/modules/onboarding/onboarding.service";
import { prisma } from "@/shared/db/prisma";
import { withTenantTx } from "@/shared/db/tenant-tx";
import { formatFixedMoney, roundMoney } from "@/shared/decimal/money";
import { conflictError, notFoundError } from "@/shared/errors/domain-error";

export const INDIAN_PINCODE_REGEX = /^[1-9][0-9]{5}$/;
export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export function parseServiceablePincodes(
  raw: string | string[] | null | undefined,
): { pincodes: string[]; invalid: string[] } {
  const tokens = Array.isArray(raw)
    ? raw.map((item) => String(item).trim())
    : String(raw ?? "")
        .split(/[\s,;]+/)
        .map((item) => item.trim());

  const seen = new Set<string>();
  const pincodes: string[] = [];
  const invalid: string[] = [];

  for (const token of tokens) {
    if (!token) continue;
    if (!INDIAN_PINCODE_REGEX.test(token)) {
      invalid.push(token);
      continue;
    }
    if (!seen.has(token)) {
      seen.add(token);
      pincodes.push(token);
    }
  }

  return { pincodes, invalid };
}

const optionalAssetUrlSchema = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .optional()
  .or(z.literal(""))
  .transform((v) => (v && v.length > 0 ? v : null))
  .refine(
    (v) =>
      v === null ||
      v.startsWith("/api/public/assets/") ||
      v.startsWith("/") ||
      v.startsWith("https://") ||
      v.startsWith("http://"),
    { message: "Asset URL must start with / or https://" },
  );

const nonNegativeMoneyField = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === "number" ? String(v) : v.trim()))
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) >= 0 && Number(v) <= 100000, {
    message: "Amount must be between 0 and 100000",
  });

const nullableMoneyField = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => {
    if (v === null || v === undefined) return null;
    const str = typeof v === "number" ? String(v) : v.trim();
    return str === "" ? null : str;
  })
  .refine(
    (v) => v === null || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) >= 0 && Number(v) <= 100000),
    { message: "Amount must be between 0 and 100000" },
  );

export const storefrontSettingsSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .refine((v) => SLUG_REGEX.test(v), {
        message: "Store URL slug must be 3-64 lowercase letters, numbers, or hyphens",
      })
      .refine((v) => !RESERVED_STOREFRONT_SLUGS.has(v), {
        message: "This store URL slug is reserved",
      }),
    storefrontEnabled: z.boolean(),
    onlineOrderingEnabled: z.boolean(),
    deliveryEnabled: z.boolean(),
    pickupEnabled: z.boolean(),
    minOrderAmount: nonNegativeMoneyField,
    deliveryFee: nonNegativeMoneyField,
    freeDeliveryAbove: nullableMoneyField,
    serviceablePincodes: z
      .union([z.array(z.string()), z.string()])
      .optional()
      .default([])
      .transform((val, ctx) => {
        const parsed = parseServiceablePincodes(val);
        if (parsed.invalid.length > 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Invalid 6-digit Indian pincode(s): ${parsed.invalid.slice(0, 5).join(", ")}`,
          });
          return z.NEVER;
        }
        if (parsed.pincodes.length > 200) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "At most 200 serviceable pincodes can be configured",
          });
          return z.NEVER;
        }
        return parsed.pincodes;
      }),
    estimatedPrepMins: z.coerce.number().int().min(5).max(480),
    openingHoursJson: z
      .record(z.string(), z.unknown())
      .nullable()
      .optional()
      .default(null),
    logoUrl: optionalAssetUrlSchema,
    bannerUrl: optionalAssetUrlSchema,
    description: z
      .string()
      .trim()
      .max(1000)
      .nullable()
      .optional()
      .or(z.literal(""))
      .transform((v) => (v && v.length > 0 ? v : null)),
    themeAccentColor: z
      .string()
      .trim()
      .nullable()
      .optional()
      .or(z.literal(""))
      .transform((v) => (v && v.length > 0 ? v : null))
      .refine((v) => v === null || HEX_COLOR_REGEX.test(v), {
        message: "Accent color must be a valid hex color (e.g. #16B8A6)",
      }),
  })
  .superRefine((data, ctx) => {
    if (data.onlineOrderingEnabled && !data.storefrontEnabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["onlineOrderingEnabled"],
        message: "Turn on Public Storefront before enabling Online Ordering",
      });
    }
    if (data.onlineOrderingEnabled && !data.deliveryEnabled && !data.pickupEnabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["deliveryEnabled"],
        message: "Enable at least Delivery or Store Pickup for online ordering",
      });
    }
  });

export type StorefrontSettingsInput = z.infer<typeof storefrontSettingsSchema>;

export interface StorefrontSettingsDto {
  storeId: string;
  tenantId: string;
  name: string;
  code: string;
  slug: string;
  storefrontEnabled: boolean;
  onlineOrderingEnabled: boolean;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  minOrderAmount: string;
  deliveryFee: string;
  freeDeliveryAbove: string | null;
  serviceablePincodes: string[];
  estimatedPrepMins: number;
  openingHoursJson: Record<string, unknown> | null;
  logoUrl: string | null;
  bannerUrl: string | null;
  description: string | null;
  themeAccentColor: string | null;
}

function mapStorefrontDto(store: {
  id: string;
  businessId: string;
  name: string;
  code: string;
  slug: string;
  storefrontEnabled: boolean;
  onlineOrderingEnabled: boolean;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  minOrderAmount: { toFixed: (d: number) => string };
  deliveryFee: { toFixed: (d: number) => string };
  freeDeliveryAbove: { toFixed: (d: number) => string } | null;
  serviceablePincodes: string[];
  estimatedPrepMins: number;
  openingHoursJson: unknown;
  logoUrl: string | null;
  bannerUrl: string | null;
  description: string | null;
  themeAccentColor: string | null;
}): StorefrontSettingsDto {
  return {
    storeId: store.id,
    tenantId: store.businessId,
    name: store.name,
    code: store.code,
    slug: store.slug,
    storefrontEnabled: store.storefrontEnabled,
    onlineOrderingEnabled: store.onlineOrderingEnabled,
    deliveryEnabled: store.deliveryEnabled,
    pickupEnabled: store.pickupEnabled,
    minOrderAmount: formatFixedMoney(roundMoney(store.minOrderAmount.toFixed(2))),
    deliveryFee: formatFixedMoney(roundMoney(store.deliveryFee.toFixed(2))),
    freeDeliveryAbove: store.freeDeliveryAbove
      ? formatFixedMoney(roundMoney(store.freeDeliveryAbove.toFixed(2)))
      : null,
    serviceablePincodes: store.serviceablePincodes,
    estimatedPrepMins: store.estimatedPrepMins,
    openingHoursJson:
      store.openingHoursJson && typeof store.openingHoursJson === "object"
        ? (store.openingHoursJson as Record<string, unknown>)
        : null,
    logoUrl: store.logoUrl,
    bannerUrl: store.bannerUrl,
    description: store.description,
    themeAccentColor: store.themeAccentColor,
  };
}

export async function getStorefrontSettings(params: {
  tenantId: string;
  storeId: string;
}): Promise<StorefrontSettingsDto> {
  const store = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    (tx) =>
      tx.store.findFirst({
        where: { id: params.storeId, businessId: params.tenantId },
      }),
  );
  if (!store) {
    throw notFoundError("Store not found");
  }
  return mapStorefrontDto(store);
}

export async function updateStorefrontSettings(params: {
  tenantId: string;
  storeId: string;
  actorUserId: string;
  input: StorefrontSettingsInput;
  ipAddress?: string | null;
}): Promise<StorefrontSettingsDto> {
  const { tenantId, storeId, actorUserId, input, ipAddress } = params;

  // Global slug uniqueness check outside RLS scope before updating
  const slugConflict = await prisma.store.findFirst({
    where: { slug: input.slug, id: { not: storeId } },
    select: { id: true },
  });
  if (slugConflict) {
    throw conflictError(
      "CONFLICT",
      `Storefront URL slug "${input.slug}" is already used by another shop.`,
    );
  }

  try {
    return await withTenantTx({ tenantId, storeId }, async (tx) => {
      const existing = await tx.store.findFirst({
        where: { id: storeId, businessId: tenantId },
      });
      if (!existing) {
        throw notFoundError("Store not found");
      }

      const beforeDto = mapStorefrontDto(existing);

      const updated = await tx.store.update({
        where: { id: storeId },
        data: {
          slug: input.slug,
          storefrontEnabled: input.storefrontEnabled,
          onlineOrderingEnabled: input.onlineOrderingEnabled,
          deliveryEnabled: input.deliveryEnabled,
          pickupEnabled: input.pickupEnabled,
          minOrderAmount: roundMoney(input.minOrderAmount),
          deliveryFee: roundMoney(input.deliveryFee),
          freeDeliveryAbove:
            input.freeDeliveryAbove !== null ? roundMoney(input.freeDeliveryAbove) : null,
          serviceablePincodes: input.serviceablePincodes,
          estimatedPrepMins: input.estimatedPrepMins,
          openingHoursJson:
            input.openingHoursJson === null
              ? Prisma.DbNull
              : (input.openingHoursJson as Prisma.InputJsonValue),
          logoUrl: input.logoUrl,
          bannerUrl: input.bannerUrl,
          description: input.description,
          themeAccentColor: input.themeAccentColor,
        },
      });

      const afterDto = mapStorefrontDto(updated);

      await recordAuditLog(tx, {
        storeId,
        actorUserId,
        action: "STORE_SETTINGS_CHANGED",
        entityType: "Store",
        entityId: storeId,
        beforeJson: beforeDto,
        afterJson: afterDto,
        reason: "Updated online storefront & delivery configuration",
        ipAddress: ipAddress ?? null,
      });

      return afterDto;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw conflictError(
        "CONFLICT",
        `Storefront URL slug "${input.slug}" is already used by another shop.`,
      );
    }
    throw err;
  }
}
