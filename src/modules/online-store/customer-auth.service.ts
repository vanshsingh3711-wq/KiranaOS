import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from "@/modules/auth/password";
import {
  generateNumericOtp,
  getOtpProvider,
  hashOtpCode,
  shouldExposeDevOtpPreview,
  verifyOtpHash,
} from "@/modules/online-store/otp-provider";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { INDIAN_PINCODE_REGEX } from "@/modules/store/storefront-settings.service";
import { normalizeIndianPhone } from "@/modules/whatsapp/whatsapp.service";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import { withTenantTx } from "@/shared/db/tenant-tx";
import {
  conflictError,
  forbiddenError,
  notFoundError,
  rateLimitedError,
  unauthenticatedError,
  validationError,
} from "@/shared/errors/domain-error";

export const CUSTOMER_SESSION_COOKIE_NAME = "kirana_cust_session";
export const OTP_TTL_SECONDS = 5 * 60;
export const OTP_MAX_VERIFY_ATTEMPTS = 5;

const OTP_RATE_WINDOW_MS = 15 * 60 * 1000;
const OTP_RATE_MAX_REQUESTS = 5;
const otpRequestAttempts = new Map<string, number[]>();

export function checkOtpRequestRateLimit(phone: string, ipAddress?: string | null): void {
  const now = Date.now();
  const cutoff = now - OTP_RATE_WINDOW_MS;
  const key = `${phone}::${ipAddress ?? "unknown"}`;
  const recent = (otpRequestAttempts.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= OTP_RATE_MAX_REQUESTS) {
    throw rateLimitedError("Too many OTP requests. Please wait a few minutes and try again.");
  }
  recent.push(now);
  otpRequestAttempts.set(key, recent);
}

export function resetAllOtpRateLimits(): void {
  otpRequestAttempts.clear();
}

export function getGuestCartCookieName(storeId: string): string {
  return `kirana_guest_${storeId.slice(0, 8)}`;
}

function getCustomerSessionTtlMs(): number {
  return 30 * 24 * 60 * 60 * 1000; // 30 days
}

export function hashCustomerSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function maskPhone(phone: string): string {
  if (phone.length <= 4) return "****";
  return `${phone.slice(0, 2)}••••••${phone.slice(-4)}`;
}

export interface CustomerAuthContext {
  sessionId: string;
  customerAccountId: string;
  phone: string;
  fullName: string | null;
  email: string | null;
  hasPassword: boolean;
}

const PASSWORD_RATE_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_RATE_MAX_FAILURES = 8;
const passwordFailureAttempts = new Map<string, number[]>();

function getPasswordRateKey(phone: string, ipAddress?: string | null): string {
  return `${phone}::${ipAddress ?? "unknown"}`;
}

export function assertCustomerPasswordRateLimit(phone: string, ipAddress?: string | null): void {
  const cutoff = Date.now() - PASSWORD_RATE_WINDOW_MS;
  const key = getPasswordRateKey(phone, ipAddress);
  const recent = (passwordFailureAttempts.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= PASSWORD_RATE_MAX_FAILURES) {
    throw rateLimitedError("Too many failed sign-in attempts. Please wait 15 minutes and try again.");
  }
}

function recordCustomerPasswordFailure(phone: string, ipAddress?: string | null): void {
  const now = Date.now();
  const cutoff = now - PASSWORD_RATE_WINDOW_MS;
  const key = getPasswordRateKey(phone, ipAddress);
  const recent = (passwordFailureAttempts.get(key) ?? []).filter((ts) => ts > cutoff);
  recent.push(now);
  passwordFailureAttempts.set(key, recent);
}

function clearCustomerPasswordRateLimit(phone: string, ipAddress?: string | null): void {
  passwordFailureAttempts.delete(getPasswordRateKey(phone, ipAddress));
}

export function resetAllCustomerPasswordRateLimits(): void {
  passwordFailureAttempts.clear();
}

const customerPasswordField = z
  .string()
  .trim()
  .min(4, "PIN or password must be at least 4 characters")
  .max(72, "Password must be at most 72 characters");

export const registerCustomerPasswordSchema = z.object({
  phone: z.string().trim().min(10, "Enter a valid 10-digit mobile number").max(20),
  password: customerPasswordField,
  fullName: z
    .string()
    .trim()
    .max(120)
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export const loginCustomerPasswordSchema = z.object({
  phone: z.string().trim().min(10, "Enter a valid 10-digit mobile number").max(20),
  password: z.string().trim().min(1, "Enter your PIN or password").max(72),
});

export const setCustomerPasswordSchema = z.object({
  currentPassword: z.string().trim().max(72).optional().or(z.literal("")),
  newPassword: customerPasswordField,
});

export const requestOtpSchema = z.object({
  phone: z.string().trim().min(10, "Enter a valid 10-digit mobile number").max(20),
});

export const verifyOtpSchema = z.object({
  challengeId: z.string().uuid("Invalid OTP challenge ID"),
  phone: z.string().trim().min(10, "Enter a valid 10-digit mobile number").max(20),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "OTP must be 6 digits"),
  fullName: z
    .string()
    .trim()
    .max(120)
    .optional()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export const updateCustomerProfileSchema = z.object({
  fullName: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  email: z
    .string()
    .trim()
    .email("Invalid email address")
    .max(160)
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const customerAddressSchema = z.object({
  label: z.string().trim().min(1, "Label is required (e.g. Home, Office)").max(48),
  recipientName: z.string().trim().min(2, "Recipient name is required").max(120),
  phone: z.string().trim().min(10, "Valid mobile number is required").max(20),
  line1: z.string().trim().min(4, "House/Flat/Building address is required").max(250),
  line2: z
    .string()
    .trim()
    .max(250)
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null)),
  landmark: z
    .string()
    .trim()
    .max(160)
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null)),
  city: z.string().trim().min(2, "City is required").max(100),
  pincode: z
    .string()
    .trim()
    .regex(INDIAN_PINCODE_REGEX, "Enter a valid 6-digit Indian pincode"),
  isDefault: z.boolean().optional().default(false),
});

export async function requestCustomerOtp(params: {
  slug: string;
  rawPhone: string;
  ipAddress?: string | null;
}) {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  const normalizedPhone = normalizeIndianPhone(params.rawPhone);
  checkOtpRequestRateLimit(normalizedPhone, params.ipAddress);

  const code = generateNumericOtp();
  const codeHash = hashOtpCode(normalizedPhone, code);
  const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000);

  const challenge = await prisma.otpChallenge.create({
    data: {
      phone: normalizedPhone,
      codeHash,
      purpose: "STOREFRONT_LOGIN",
      expiresAt,
      ipAddress: params.ipAddress ?? null,
    },
    select: { id: true },
  });

  const provider = getOtpProvider();
  const sendRes = await provider.sendOtp({
    phone: normalizedPhone,
    code,
    expiresMinutes: Math.round(OTP_TTL_SECONDS / 60),
    storeName: store.dto.name,
  });

  return {
    challengeId: challenge.id,
    expiresInSec: OTP_TTL_SECONDS,
    phoneMasked: maskPhone(normalizedPhone),
    provider: sendRes.provider,
    ...(shouldExposeDevOtpPreview() ? { devOtpPreview: code } : {}),
  };
}

async function mergeGuestCartInTx(
  tx: DbTransactionClient,
  params: {
    tenantId: string;
    storeId: string;
    customerAccountId: string;
    guestToken: string;
  },
) {
  const guestCart = await tx.onlineCart.findFirst({
    where: { storeId: params.storeId, guestToken: params.guestToken },
    include: { items: true },
  });
  if (!guestCart) {
    return;
  }

  if (guestCart.items.length === 0) {
    await tx.onlineCart.delete({ where: { id: guestCart.id } });
    return;
  }

  const customerCart = await tx.onlineCart.findUnique({
    where: {
      storeId_customerAccountId: {
        storeId: params.storeId,
        customerAccountId: params.customerAccountId,
      },
    },
    include: { items: true },
  });

  if (!customerCart) {
    await tx.onlineCart.update({
      where: { id: guestCart.id },
      data: {
        customerAccountId: params.customerAccountId,
        guestToken: null,
      },
    });
    return;
  }

  const existingByKey = new Map(
    customerCart.items.map((item) => [`${item.productId}:${item.unitId}`, item]),
  );

  for (const gItem of guestCart.items) {
    const existing = existingByKey.get(`${gItem.productId}:${gItem.unitId}`);
    if (existing) {
      await tx.onlineCartItem.update({
        where: { id: existing.id },
        data: {
          unitQty: Number(existing.unitQty) + Number(gItem.unitQty),
        },
      });
    } else {
      await tx.onlineCartItem.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          cartId: customerCart.id,
          productId: gItem.productId,
          unitId: gItem.unitId,
          unitQty: gItem.unitQty,
        },
      });
    }
  }

  await tx.onlineCart.delete({ where: { id: guestCart.id } });
}

export async function verifyCustomerOtp(params: {
  slug: string;
  challengeId: string;
  rawPhone: string;
  otp: string;
  fullName?: string;
  guestToken?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  const normalizedPhone = normalizeIndianPhone(params.rawPhone);

  const challenge = await prisma.otpChallenge.findUnique({
    where: { id: params.challengeId },
  });

  if (!challenge || challenge.phone !== normalizedPhone) {
    throw validationError("Invalid OTP challenge or mobile number");
  }
  if (challenge.consumedAt !== null) {
    throw validationError("This OTP has already been used. Request a new OTP.");
  }
  if (challenge.expiresAt.getTime() <= Date.now()) {
    throw validationError("OTP has expired. Request a new OTP.");
  }
  if (challenge.attempts >= OTP_MAX_VERIFY_ATTEMPTS) {
    throw rateLimitedError("Maximum OTP attempts exceeded. Request a new OTP.");
  }

  const isMatch = verifyOtpHash(normalizedPhone, params.otp, challenge.codeHash);
  if (!isMatch) {
    await prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: { attempts: { increment: 1 } },
    });
    const remaining = Math.max(0, OTP_MAX_VERIFY_ATTEMPTS - (challenge.attempts + 1));
    throw validationError(
      remaining > 0
        ? `Incorrect OTP code (${remaining} attempt${remaining === 1 ? "" : "s"} left)`
        : "Maximum OTP attempts exceeded. Request a new OTP.",
    );
  }

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashCustomerSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + getCustomerSessionTtlMs());

  const account = await prisma.$transaction(async (tx) => {
    await tx.otpChallenge.update({
      where: { id: challenge.id },
      data: { consumedAt: new Date() },
    });

    const existingAcc = await tx.customerAccount.findUnique({
      where: { phone: normalizedPhone },
    });

    if (existingAcc && !existingAcc.isActive) {
      throw forbiddenError("Customer account is disabled");
    }

    const saved = existingAcc
      ? await tx.customerAccount.update({
          where: { id: existingAcc.id },
          data: {
            lastLoginAt: new Date(),
            ...(params.fullName && !existingAcc.fullName ? { fullName: params.fullName } : {}),
          },
        })
      : await tx.customerAccount.create({
          data: {
            phone: normalizedPhone,
            fullName: params.fullName ?? null,
            isActive: true,
            lastLoginAt: new Date(),
          },
        });

    await tx.customerSession.create({
      data: {
        customerAccountId: saved.id,
        tokenHash,
        expiresAt,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
      },
    });

    return saved;
  });

  if (params.guestToken) {
    await withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
      await mergeGuestCartInTx(tx, {
        tenantId: store.tenantId,
        storeId: store.storeId,
        customerAccountId: account.id,
        guestToken: params.guestToken!,
      });
    });
  }

  return {
    rawToken,
    expiresAt,
    customerAccount: {
      id: account.id,
      phone: account.phone,
      fullName: account.fullName,
      email: account.email,
      hasPassword: Boolean(account.passwordHash),
    },
  };
}

export async function registerCustomerWithPassword(params: {
  slug: string;
  rawPhone: string;
  password: string;
  fullName?: string;
  guestToken?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  const normalizedPhone = normalizeIndianPhone(params.rawPhone);
  assertCustomerPasswordRateLimit(normalizedPhone, params.ipAddress);

  const existing = await prisma.customerAccount.findUnique({
    where: { phone: normalizedPhone },
    select: { id: true, passwordHash: true, isActive: true },
  });

  if (existing) {
    if (!existing.isActive) {
      throw forbiddenError("Customer account is disabled");
    }
    throw conflictError(
      "CONFLICT",
      existing.passwordHash
        ? "An account with this mobile number already exists. Please sign in instead."
        : "This mobile number already has an account. Sign in with OTP to set a PIN or password.",
    );
  }

  const passwordHash = await hashPassword(params.password);
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashCustomerSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + getCustomerSessionTtlMs());

  const account = await prisma.$transaction(async (tx) => {
    const created = await tx.customerAccount.create({
      data: {
        phone: normalizedPhone,
        passwordHash,
        fullName: params.fullName ?? null,
        isActive: true,
        lastLoginAt: new Date(),
      },
    });
    await tx.customerSession.create({
      data: {
        customerAccountId: created.id,
        tokenHash,
        expiresAt,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
      },
    });
    return created;
  });

  if (params.guestToken) {
    await withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
      await mergeGuestCartInTx(tx, {
        tenantId: store.tenantId,
        storeId: store.storeId,
        customerAccountId: account.id,
        guestToken: params.guestToken!,
      });
    });
  }

  return {
    rawToken,
    expiresAt,
    customerAccount: {
      id: account.id,
      phone: account.phone,
      fullName: account.fullName,
      email: account.email,
      hasPassword: true,
    },
  };
}

export async function loginCustomerWithPassword(params: {
  slug: string;
  rawPhone: string;
  password: string;
  guestToken?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  const normalizedPhone = normalizeIndianPhone(params.rawPhone);
  assertCustomerPasswordRateLimit(normalizedPhone, params.ipAddress);

  const account = await prisma.customerAccount.findUnique({
    where: { phone: normalizedPhone },
  });

  if (!account || !account.passwordHash) {
    await verifyDummyPassword(params.password);
    recordCustomerPasswordFailure(normalizedPhone, params.ipAddress);
    throw unauthenticatedError("Invalid mobile number or PIN/password");
  }

  if (!account.isActive) {
    throw forbiddenError("Customer account is disabled");
  }

  const isMatch = await verifyPassword(account.passwordHash, params.password);
  if (!isMatch) {
    recordCustomerPasswordFailure(normalizedPhone, params.ipAddress);
    throw unauthenticatedError("Invalid mobile number or PIN/password");
  }

  clearCustomerPasswordRateLimit(normalizedPhone, params.ipAddress);

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashCustomerSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + getCustomerSessionTtlMs());

  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.customerAccount.update({
      where: { id: account.id },
      data: { lastLoginAt: new Date() },
    });
    await tx.customerSession.create({
      data: {
        customerAccountId: saved.id,
        tokenHash,
        expiresAt,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
      },
    });
    return saved;
  });

  if (params.guestToken) {
    await withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
      await mergeGuestCartInTx(tx, {
        tenantId: store.tenantId,
        storeId: store.storeId,
        customerAccountId: updated.id,
        guestToken: params.guestToken!,
      });
    });
  }

  return {
    rawToken,
    expiresAt,
    customerAccount: {
      id: updated.id,
      phone: updated.phone,
      fullName: updated.fullName,
      email: updated.email,
      hasPassword: true,
    },
  };
}

export async function setCustomerPassword(params: {
  customerAccountId: string;
  currentPassword?: string;
  newPassword: string;
}) {
  const account = await prisma.customerAccount.findUnique({
    where: { id: params.customerAccountId },
    select: { id: true, passwordHash: true, isActive: true },
  });
  if (!account || !account.isActive) {
    throw forbiddenError("Customer account is unavailable");
  }
  if (account.passwordHash) {
    if (!params.currentPassword) {
      throw validationError("Enter your current PIN or password to change it");
    }
    const ok = await verifyPassword(account.passwordHash, params.currentPassword);
    if (!ok) {
      throw unauthenticatedError("Current PIN or password is incorrect");
    }
  }
  const passwordHash = await hashPassword(params.newPassword);
  await prisma.customerAccount.update({
    where: { id: account.id },
    data: { passwordHash },
  });
  return { hasPassword: true };
}

export async function getCustomerContextFromToken(
  rawToken: string | undefined,
): Promise<CustomerAuthContext | null> {
  if (!rawToken || rawToken.length < 16) {
    return null;
  }
  const tokenHash = hashCustomerSessionToken(rawToken);
  const session = await prisma.customerSession.findUnique({
    where: { tokenHash },
    include: { customerAccount: true },
  });
  if (!session || session.revokedAt !== null || session.expiresAt.getTime() <= Date.now()) {
    return null;
  }
  if (!session.customerAccount.isActive) {
    return null;
  }
  return {
    sessionId: session.id,
    customerAccountId: session.customerAccount.id,
    phone: session.customerAccount.phone,
    fullName: session.customerAccount.fullName,
    email: session.customerAccount.email,
    hasPassword: Boolean(session.customerAccount.passwordHash),
  };
}

export async function getServerCustomerContext(): Promise<CustomerAuthContext | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
  return getCustomerContextFromToken(rawToken);
}

export async function requireCustomerAuth(request?: NextRequest): Promise<CustomerAuthContext> {
  const rawToken = request
    ? request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value
    : (await cookies()).get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
  const ctx = await getCustomerContextFromToken(rawToken);
  if (!ctx) {
    throw unauthenticatedError("Please sign in with your mobile OTP");
  }
  return ctx;
}

export async function logoutCustomerSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashCustomerSessionToken(rawToken);
  await prisma.customerSession.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function updateCustomerProfile(
  customerAccountId: string,
  input: z.infer<typeof updateCustomerProfileSchema>,
) {
  const updated = await prisma.customerAccount.update({
    where: { id: customerAccountId },
    data: {
      fullName: input.fullName,
      ...(input.email !== undefined ? { email: input.email } : {}),
    },
    select: {
      id: true,
      phone: true,
      fullName: true,
      email: true,
    },
  });
  return updated;
}

export interface CustomerAddressDto {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  pincode: string;
  isDefault: boolean;
  isServiceable?: boolean;
}

export async function listCustomerAddresses(
  customerAccountId: string,
  serviceablePincodes?: string[],
): Promise<CustomerAddressDto[]> {
  const rows = await prisma.customerAddress.findMany({
    where: { customerAccountId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });

  const pinSet = serviceablePincodes && serviceablePincodes.length > 0 ? new Set(serviceablePincodes) : null;

  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    recipientName: row.recipientName,
    phone: row.phone,
    line1: row.line1,
    line2: row.line2,
    landmark: row.landmark,
    city: row.city,
    pincode: row.pincode,
    isDefault: row.isDefault,
    ...(pinSet ? { isServiceable: pinSet.has(row.pincode) } : { isServiceable: true }),
  }));
}

export async function createCustomerAddress(
  customerAccountId: string,
  input: z.infer<typeof customerAddressSchema>,
): Promise<CustomerAddressDto> {
  const normalizedPhone = normalizeIndianPhone(input.phone);

  const row = await prisma.$transaction(async (tx) => {
    const existingCount = await tx.customerAddress.count({
      where: { customerAccountId },
    });
    const makeDefault = input.isDefault || existingCount === 0;
    if (makeDefault) {
      await tx.customerAddress.updateMany({
        where: { customerAccountId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return tx.customerAddress.create({
      data: {
        customerAccountId,
        label: input.label,
        recipientName: input.recipientName,
        phone: normalizedPhone,
        line1: input.line1,
        line2: input.line2 ?? null,
        landmark: input.landmark ?? null,
        city: input.city,
        pincode: input.pincode,
        isDefault: makeDefault,
      },
    });
  });

  return {
    id: row.id,
    label: row.label,
    recipientName: row.recipientName,
    phone: row.phone,
    line1: row.line1,
    line2: row.line2,
    landmark: row.landmark,
    city: row.city,
    pincode: row.pincode,
    isDefault: row.isDefault,
  };
}

export async function updateCustomerAddress(
  customerAccountId: string,
  addressId: string,
  input: z.infer<typeof customerAddressSchema>,
): Promise<CustomerAddressDto> {
  const normalizedPhone = normalizeIndianPhone(input.phone);

  const row = await prisma.$transaction(async (tx) => {
    const existing = await tx.customerAddress.findFirst({
      where: { id: addressId, customerAccountId },
    });
    if (!existing) {
      throw notFoundError("Saved address not found");
    }

    if (input.isDefault) {
      await tx.customerAddress.updateMany({
        where: { customerAccountId, isDefault: true, id: { not: addressId } },
        data: { isDefault: false },
      });
    }

    return tx.customerAddress.update({
      where: { id: addressId },
      data: {
        label: input.label,
        recipientName: input.recipientName,
        phone: normalizedPhone,
        line1: input.line1,
        line2: input.line2 ?? null,
        landmark: input.landmark ?? null,
        city: input.city,
        pincode: input.pincode,
        isDefault: input.isDefault,
      },
    });
  });

  return {
    id: row.id,
    label: row.label,
    recipientName: row.recipientName,
    phone: row.phone,
    line1: row.line1,
    line2: row.line2,
    landmark: row.landmark,
    city: row.city,
    pincode: row.pincode,
    isDefault: row.isDefault,
  };
}

export async function deleteCustomerAddress(
  customerAccountId: string,
  addressId: string,
): Promise<{ deleted: true }> {
  const existing = await prisma.customerAddress.findFirst({
    where: { id: addressId, customerAccountId },
    select: { id: true, isDefault: true },
  });
  if (!existing) {
    throw notFoundError("Saved address not found");
  }

  await prisma.$transaction(async (tx) => {
    await tx.customerAddress.delete({ where: { id: addressId } });
    if (existing.isDefault) {
      const nextDefault = await tx.customerAddress.findFirst({
        where: { customerAccountId },
        orderBy: [{ createdAt: "desc" }],
        select: { id: true },
      });
      if (nextDefault) {
        await tx.customerAddress.update({
          where: { id: nextDefault.id },
          data: { isDefault: true },
        });
      }
    }
  });

  return { deleted: true };
}

export function setCustomerSessionCookie(
  response: NextResponse,
  rawToken: string,
  expiresAt: Date,
): void {
  const isSecure =
    process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE === "true";

  response.cookies.set(CUSTOMER_SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    secure: isSecure,
  });
}

export function clearCustomerSessionCookie(response: NextResponse): void {
  response.cookies.set(CUSTOMER_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export function setGuestCartCookie(
  response: NextResponse,
  storeId: string,
  guestToken: string,
): void {
  const isSecure =
    process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE === "true";

  response.cookies.set(getGuestCartCookieName(storeId), guestToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
    secure: isSecure,
  });
}
