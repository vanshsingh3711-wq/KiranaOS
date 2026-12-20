import { randomUUID } from "node:crypto";
import { GstRegistrationType, LocaleCode, PlanCode } from "@prisma/client";
import { z } from "zod";
import { seedStoreDefaults } from "@/modules/accounting/coa-seed";
import {
  ensureUserStoreMembership,
  provisionTenantDefaults,
  resolveTenantEntitlements,
} from "@/modules/auth/entitlements";
import { hashPassword } from "@/modules/auth/password";
import { getPermissionsForRole } from "@/modules/auth/permissions";
import { passwordSchema, usernameSchema } from "@/modules/auth/schema";
import type { AuthenticatedUserSummary } from "@/modules/auth/service";
import { createSessionRecord, type SessionClientMeta } from "@/modules/auth/session";
import { INDIAN_GSTIN_REGEX } from "@/modules/store/schema";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import { conflictError, rateLimitedError } from "@/shared/errors/domain-error";

export const RESERVED_STOREFRONT_SLUGS = new Set([
  "api",
  "admin",
  "app",
  "assets",
  "audit",
  "cashbook",
  "customers",
  "dashboard",
  "expenses",
  "inventory",
  "khata",
  "login",
  "logout",
  "onboarding",
  "orders",
  "pos",
  "products",
  "public",
  "purchases",
  "quick-entry",
  "reports",
  "sales",
  "settings",
  "setup",
  "staff",
  "store",
  "stores",
  "suppliers",
  "voice",
]);

export const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/;

const ONBOARD_WINDOW_MS = 15 * 60 * 1000;
const ONBOARD_MAX_PER_IP = 12;
const onboardingAttempts = new Map<string, number[]>();

export function checkOnboardingRateLimit(ipAddress?: string | null): void {
  if (!ipAddress) return;
  const now = Date.now();
  const cutoff = now - ONBOARD_WINDOW_MS;
  const recent = (onboardingAttempts.get(ipAddress) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= ONBOARD_MAX_PER_IP) {
    throw rateLimitedError("Too many onboarding attempts. Please try again later.");
  }
  recent.push(now);
  onboardingAttempts.set(ipAddress, recent);
}

export function resetOnboardingRateLimits(): void {
  onboardingAttempts.clear();
}

export function normalizeUrlSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function buildStoreCodeFromName(name: string): string {
  const cleaned = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 12);
  const suffix = randomUUID().replace(/-/g, "").slice(0, 4).toUpperCase();
  return cleaned.length >= 2 ? `${cleaned}-${suffix}` : `SHOP-${suffix}`;
}

export const onboardTenantSchema = z.object({
  businessName: z.string().trim().min(2, "Business name must be at least 2 characters").max(160),
  storeName: z.string().trim().min(2, "Store name must be at least 2 characters").max(160),
  storeSlug: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : undefined))
    .refine((v) => v === undefined || SLUG_REGEX.test(v), {
      message: "Store URL slug must be 3-64 lowercase letters, numbers, or hyphens",
    })
    .refine((v) => v === undefined || !RESERVED_STOREFRONT_SLUGS.has(v), {
      message: "This store URL slug is reserved. Choose another name.",
    }),
  storeCode: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : undefined))
    .refine((v) => v === undefined || /^[A-Z0-9_-]{3,24}$/.test(v), {
      message: "Store code must be 3-24 uppercase letters, numbers, - or _",
    }),
  phone: z
    .string()
    .trim()
    .max(32)
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null)),
  email: z
    .string()
    .trim()
    .email("Invalid email address")
    .max(160)
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null)),
  address: z
    .string()
    .trim()
    .max(500)
    .optional()
    .or(z.literal(""))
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
  planCode: z.nativeEnum(PlanCode).default("CORE"),
  ownerName: z.string().trim().min(2, "Owner name must be at least 2 characters").max(120),
  username: usernameSchema,
  password: passwordSchema,
});

export type OnboardTenantInput = z.infer<typeof onboardTenantSchema>;

async function allocateUniqueBusinessSlug(
  tx: DbTransactionClient,
  businessName: string,
): Promise<string> {
  const baseRaw = normalizeUrlSlug(businessName);
  const base =
    baseRaw.length >= 3 && !RESERVED_STOREFRONT_SLUGS.has(baseRaw) ? baseRaw : "kirana-shop";
  let candidate = base;
  let counter = 1;
  while (true) {
    const taken = await tx.business.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
    counter += 1;
    candidate = `${base.slice(0, 56)}-${counter}`;
  }
}

async function allocateUniqueStoreSlug(
  tx: DbTransactionClient,
  storeName: string,
  requestedSlug?: string,
): Promise<string> {
  if (requestedSlug) {
    const existing = await tx.store.findUnique({
      where: { slug: requestedSlug },
      select: { id: true },
    });
    if (existing) {
      throw conflictError(
        "CONFLICT",
        `Storefront URL slug "${requestedSlug}" is already taken. Choose another slug.`,
      );
    }
    return requestedSlug;
  }

  const baseRaw = normalizeUrlSlug(storeName);
  const base =
    baseRaw.length >= 3 && !RESERVED_STOREFRONT_SLUGS.has(baseRaw) ? baseRaw : "kirana-store";
  let candidate = base;
  let counter = 1;
  while (true) {
    const existing = await tx.store.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!existing && !RESERVED_STOREFRONT_SLUGS.has(candidate)) {
      return candidate;
    }
    counter += 1;
    candidate = `${base.slice(0, 56)}-${counter}`;
  }
}

async function allocateUniqueStoreCode(
  tx: DbTransactionClient,
  storeName: string,
  requestedCode?: string,
): Promise<string> {
  if (requestedCode) {
    const existing = await tx.store.findUnique({
      where: { code: requestedCode },
      select: { id: true },
    });
    if (existing) {
      throw conflictError(
        "CONFLICT",
        `Store code "${requestedCode}" is already taken. Choose another code.`,
      );
    }
    return requestedCode;
  }

  while (true) {
    const candidate = buildStoreCodeFromName(storeName);
    const existing = await tx.store.findUnique({
      where: { code: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
}

export async function onboardTenant(
  input: OnboardTenantInput,
  meta: SessionClientMeta,
): Promise<AuthenticatedUserSummary & { rawToken: string; expiresAt: Date }> {
  const passwordHash = await hashPassword(input.password);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(77002)`;

    const businessSlug = await allocateUniqueBusinessSlug(tx, input.businessName);
    const storeSlug = await allocateUniqueStoreSlug(tx, input.storeName, input.storeSlug);
    const storeCode = await allocateUniqueStoreCode(tx, input.storeName, input.storeCode);

    const business = await tx.business.create({
      data: {
        name: input.businessName,
        legalName: input.businessName,
        slug: businessSlug,
        status: "ACTIVE",
        planCode: input.planCode,
        ownerEmail: input.email,
        ownerPhone: input.phone,
      },
    });

    const store = await tx.store.create({
      data: {
        businessId: business.id,
        name: input.storeName,
        code: storeCode,
        slug: storeSlug,
        phone: input.phone,
        email: input.email,
        address: input.address,
        gstRegistrationType: input.gstRegistrationType,
        gstin: input.gstin,
        defaultLocale: input.defaultLocale,
        storefrontEnabled: input.planCode === "CORE_ONLINE",
        onlineOrderingEnabled: input.planCode === "CORE_ONLINE",
        deliveryEnabled: true,
        pickupEnabled: true,
        isActive: true,
      },
    });

    await provisionTenantDefaults(tx, {
      tenantId: business.id,
      planCode: input.planCode,
      maxStoresLimit: 1,
    });

    await seedStoreDefaults(tx, store.id);

    const owner = await tx.user.create({
      data: {
        tenantId: business.id,
        storeId: store.id,
        fullName: input.ownerName,
        username: input.username,
        phone: input.phone,
        email: input.email,
        passwordHash,
        role: "OWNER",
        preferredLocale: input.defaultLocale,
        maxDiscountPct: "100.00",
        isActive: true,
        lastLoginAt: new Date(),
      },
    });

    await ensureUserStoreMembership(tx, {
      tenantId: business.id,
      userId: owner.id,
      storeId: store.id,
      role: "OWNER",
      isActive: true,
    });

    const { rawToken, expiresAt } = await createSessionRecord(tx, {
      tenantId: business.id,
      userId: owner.id,
      storeId: store.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    await tx.loginHistory.create({
      data: {
        tenantId: business.id,
        storeId: store.id,
        userId: owner.id,
        usernameAttempted: owner.username,
        success: true,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });

    const entitlementSummary = await resolveTenantEntitlements(tx, business.id);

    return {
      rawToken,
      expiresAt,
      user: {
        id: owner.id,
        fullName: owner.fullName,
        username: owner.username,
        role: owner.role,
        preferredLocale: owner.preferredLocale,
        permissions: getPermissionsForRole(owner.role),
      },
      tenant: {
        id: business.id,
        name: business.name,
        slug: business.slug,
        status: business.status,
        planCode: business.planCode,
      },
      store: {
        id: store.id,
        name: store.name,
        code: store.code,
        slug: store.slug,
        defaultLocale: store.defaultLocale,
        currency: store.currency,
        timezone: store.timezone,
      },
      entitlements: entitlementSummary.entitlements,
    };
  });
}
