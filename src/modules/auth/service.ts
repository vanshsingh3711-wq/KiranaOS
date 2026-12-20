import type { Prisma } from "@prisma/client";
import { seedStoreDefaults } from "@/modules/accounting/coa-seed";
import {
  ensureUserStoreMembership,
  provisionTenantDefaults,
  resolveTenantEntitlements,
} from "@/modules/auth/entitlements";
import { hashPassword, verifyDummyPassword, verifyPassword } from "@/modules/auth/password";
import { getPermissionsForRole, type Permission } from "@/modules/auth/permissions";
import {
  checkLoginRateLimit,
  clearFailedLoginAttempts,
  recordFailedLoginAttempt,
} from "@/modules/auth/rate-limit";
import type {
  BootstrapOwnerInput,
  LoginInput,
  UpdatePreferencesInput,
} from "@/modules/auth/schema";
import { createSessionRecord, hashSessionToken, type SessionClientMeta } from "@/modules/auth/session";
import { prisma } from "@/shared/db/prisma";
import {
  businessRuleError,
  conflictError,
  forbiddenError,
  unauthenticatedError,
  validationError,
} from "@/shared/errors/domain-error";

export interface AuthenticatedUserSummary {
  user: {
    id: string;
    fullName: string;
    username: string;
    role: "OWNER" | "MANAGER" | "CASHIER" | "INVENTORY_MANAGER";
    preferredLocale: "en" | "hi" | "mr";
    permissions: Permission[];
  };
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: "ACTIVE" | "SUSPENDED" | "PENDING";
    planCode: "CORE" | "CORE_ONLINE";
  };
  store: {
    id: string;
    name: string;
    code: string;
    slug: string;
    defaultLocale: "en" | "hi" | "mr";
    currency: string;
    timezone: string;
  };
  entitlements: string[];
}

function buildStoreCode(storeName: string): string {
  const cleaned = storeName
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 16);
  return cleaned.length >= 2 ? `${cleaned}-01` : "MAIN-01";
}

function buildSlugBase(input: string, fallback: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned.length >= 2 ? cleaned : fallback;
}

let bootstrapInitializedCacheExpiresAt = 0;
const BOOTSTRAP_CACHE_TTL_MS = 5 * 60 * 1000;

export async function getBootstrapStatus(): Promise<{
  needsInitialSetup: boolean;
  appName: string;
}> {
  const appName = process.env.NEXT_PUBLIC_APP_NAME ?? "KiranaOS";
  const canUseCache =
    process.env.NODE_ENV === "production" && !process.env.VITEST;

  if (canUseCache && Date.now() < bootstrapInitializedCacheExpiresAt) {
    return {
      needsInitialSetup: false,
      appName,
    };
  }

  const firstUser = await prisma.user.findFirst({ select: { id: true } });
  const needsInitialSetup = !firstUser;
  if (canUseCache && !needsInitialSetup) {
    bootstrapInitializedCacheExpiresAt = Date.now() + BOOTSTRAP_CACHE_TTL_MS;
  }

  return {
    needsInitialSetup,
    appName,
  };
}

export async function bootstrapOwner(
  input: BootstrapOwnerInput,
  meta: SessionClientMeta,
): Promise<AuthenticatedUserSummary & { rawToken: string; expiresAt: Date }> {
  const passwordHash = await hashPassword(input.password);
  const storeCode = buildStoreCode(input.storeName);

  return prisma.$transaction(async (tx) => {
    // Serialize initial setup across concurrent requests.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(77001)`;

    const existingUsers = await tx.user.count();
    if (existingUsers > 0) {
      throw conflictError(
        "CONFLICT",
        "Initial owner setup has already been completed. Please sign in.",
      );
    }

    const business = await tx.business.create({
      data: {
        name: input.businessName,
        legalName: input.businessName,
        slug: buildSlugBase(input.businessName, "kirana-shop"),
        status: "ACTIVE",
        planCode: "CORE",
        ownerPhone: input.phone,
      },
    });

    const store = await tx.store.create({
      data: {
        businessId: business.id,
        name: input.storeName,
        code: storeCode,
        slug: buildSlugBase(input.storeName, "main-store"),
        phone: input.phone,
        address: input.address,
        gstRegistrationType: input.gstRegistrationType,
        gstin: input.gstin,
        defaultLocale: input.defaultLocale,
      },
    });

    await provisionTenantDefaults(tx, {
      tenantId: business.id,
      planCode: "CORE",
    });

    await seedStoreDefaults(tx, store.id);

    const owner = await tx.user.create({
      data: {
        tenantId: business.id,
        storeId: store.id,
        fullName: input.ownerName,
        username: input.username,
        phone: input.phone,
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

export async function loginWithPassword(
  input: LoginInput,
  meta: SessionClientMeta,
): Promise<AuthenticatedUserSummary & { rawToken: string; expiresAt: Date }> {
  const tenantQualifier = input.storeCode ?? input.tenantSlug;
  const rateLimitKey = tenantQualifier ? `${tenantQualifier}:${input.username}` : input.username;
  checkLoginRateLimit(rateLimitKey, meta.ipAddress);

  const userInclude = {
    store: { include: { business: true } },
    userMemberships: {
      include: { storeMemberships: true },
    },
  } satisfies Prisma.UserInclude;

  type CandidateUser = Prisma.UserGetPayload<{ include: typeof userInclude }>;
  type TargetStore = Prisma.StoreGetPayload<{ include: { business: true } }>;

  let candidateUser: CandidateUser | null = null;
  let targetStore: TargetStore | null = null;

  if (input.storeCode) {
    const storeByCode = await prisma.store.findUnique({
      where: { code: input.storeCode },
      include: { business: true },
    });
    if (!storeByCode) {
      await verifyDummyPassword(input.password);
      recordFailedLoginAttempt(rateLimitKey, meta.ipAddress);
      await prisma.loginHistory.create({
        data: {
          usernameAttempted: input.username,
          success: false,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ?? null,
          failureReason: "STORE_NOT_FOUND",
        },
      });
      throw unauthenticatedError("Invalid store code, username, or password");
    }

    targetStore = storeByCode;
    candidateUser =
      (await prisma.user.findFirst({
        where: { storeId: storeByCode.id, username: input.username },
        include: userInclude,
      })) ??
      (await prisma.user.findFirst({
        where: { tenantId: storeByCode.businessId, username: input.username },
        include: userInclude,
      }));
  } else if (input.tenantSlug) {
    const tenantBySlug = await prisma.business.findUnique({
      where: { slug: input.tenantSlug },
      select: { id: true },
    });
    if (!tenantBySlug) {
      await verifyDummyPassword(input.password);
      recordFailedLoginAttempt(rateLimitKey, meta.ipAddress);
      await prisma.loginHistory.create({
        data: {
          usernameAttempted: input.username,
          success: false,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ?? null,
          failureReason: "TENANT_NOT_FOUND",
        },
      });
      throw unauthenticatedError("Invalid shop slug, username, or password");
    }

    const matches = await prisma.user.findMany({
      where: { tenantId: tenantBySlug.id, username: input.username },
      include: userInclude,
      take: 2,
    });
    if (matches.length > 1) {
      await verifyDummyPassword(input.password);
      throw validationError(
        "Multiple branch stores use this username. Please enter your Store Code to sign in.",
        { requiresStoreCode: true },
      );
    }
    candidateUser = matches[0] ?? null;
    targetStore = candidateUser?.store ?? null;
  } else {
    const matches = await prisma.user.findMany({
      where: { username: input.username },
      include: userInclude,
      take: 2,
    });
    if (matches.length > 1) {
      await verifyDummyPassword(input.password);
      throw validationError(
        "Multiple stores share this username. Enter your Store Code to sign in.",
        { requiresStoreCode: true },
      );
    }
    candidateUser = matches[0] ?? null;
    targetStore = candidateUser?.store ?? null;
  }

  if (!candidateUser || !targetStore) {
    await verifyDummyPassword(input.password);
    recordFailedLoginAttempt(rateLimitKey, meta.ipAddress);
    await prisma.loginHistory.create({
      data: {
        ...(targetStore ? { tenantId: targetStore.businessId, storeId: targetStore.id } : {}),
        usernameAttempted: input.username,
        success: false,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        failureReason: "USER_NOT_FOUND",
      },
    });
    throw unauthenticatedError(
      input.storeCode
        ? "Invalid store code, username, or password"
        : "Invalid username or password",
    );
  }

  const targetTenant = targetStore.business;

  if (targetTenant.status !== "ACTIVE") {
    await verifyDummyPassword(input.password);
    recordFailedLoginAttempt(rateLimitKey, meta.ipAddress);
    await prisma.loginHistory.create({
      data: {
        tenantId: targetTenant.id,
        storeId: targetStore.id,
        userId: candidateUser.id,
        usernameAttempted: input.username,
        success: false,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        failureReason: "TENANT_SUSPENDED",
      },
    });
    throw forbiddenError("Store account is suspended. Please contact support.");
  }

  if (!candidateUser.isActive || !targetStore.isActive) {
    await verifyDummyPassword(input.password);
    recordFailedLoginAttempt(rateLimitKey, meta.ipAddress);
    await prisma.loginHistory.create({
      data: {
        tenantId: targetTenant.id,
        storeId: targetStore.id,
        userId: candidateUser.id,
        usernameAttempted: input.username,
        success: false,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        failureReason: candidateUser.isActive ? "STORE_DISABLED" : "USER_DISABLED",
      },
    });
    throw unauthenticatedError("Account is disabled. Contact store owner.");
  }

  const membership = candidateUser.userMemberships.find(
    (m) => m.tenantId === targetTenant.id && m.isActive,
  );
  const storeMembership = membership?.storeMemberships.find(
    (sm) => sm.storeId === targetStore.id,
  );
  const hasStoreAccess =
    Boolean(membership) &&
    (storeMembership ? storeMembership.isActive : membership!.role === "OWNER");

  if (!hasStoreAccess || !membership) {
    await verifyDummyPassword(input.password);
    recordFailedLoginAttempt(rateLimitKey, meta.ipAddress);
    await prisma.loginHistory.create({
      data: {
        tenantId: targetTenant.id,
        storeId: targetStore.id,
        userId: candidateUser.id,
        usernameAttempted: input.username,
        success: false,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        failureReason: "MEMBERSHIP_INACTIVE",
      },
    });
    throw forbiddenError("Your membership for this store is inactive or revoked.");
  }

  const entitlementSummary = await resolveTenantEntitlements(prisma, targetTenant.id);
  if (
    entitlementSummary.subscriptionStatus === "SUSPENDED" ||
    entitlementSummary.subscriptionStatus === "CANCELLED"
  ) {
    await verifyDummyPassword(input.password);
    recordFailedLoginAttempt(rateLimitKey, meta.ipAddress);
    await prisma.loginHistory.create({
      data: {
        tenantId: targetTenant.id,
        storeId: targetStore.id,
        userId: candidateUser.id,
        usernameAttempted: input.username,
        success: false,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        failureReason: "SUBSCRIPTION_SUSPENDED",
      },
    });
    throw forbiddenError("Store subscription is suspended. Please contact support.");
  }

  const passwordValid = await verifyPassword(candidateUser.passwordHash, input.password);
  if (!passwordValid) {
    recordFailedLoginAttempt(rateLimitKey, meta.ipAddress);
    await prisma.loginHistory.create({
      data: {
        tenantId: targetTenant.id,
        storeId: targetStore.id,
        userId: candidateUser.id,
        usernameAttempted: input.username,
        success: false,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        failureReason: "INVALID_PASSWORD",
      },
    });
    throw unauthenticatedError(
      input.storeCode
        ? "Invalid store code, username, or password"
        : "Invalid username or password",
    );
  }

  clearFailedLoginAttempts(rateLimitKey, meta.ipAddress);

  const effectiveRole = storeMembership?.roleOverride ?? membership.role;

  const { rawToken, expiresAt } = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: candidateUser.id },
      data: { lastLoginAt: new Date() },
    });

    await tx.loginHistory.create({
      data: {
        tenantId: targetTenant.id,
        storeId: targetStore.id,
        userId: candidateUser.id,
        usernameAttempted: input.username,
        success: true,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });

    return createSessionRecord(tx, {
      tenantId: targetTenant.id,
      userId: candidateUser.id,
      storeId: targetStore.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  });

  return {
    rawToken,
    expiresAt,
    user: {
      id: candidateUser.id,
      fullName: candidateUser.fullName,
      username: candidateUser.username,
      role: effectiveRole,
      preferredLocale: candidateUser.preferredLocale,
      permissions: getPermissionsForRole(effectiveRole),
    },
    tenant: {
      id: targetTenant.id,
      name: targetTenant.name,
      slug: targetTenant.slug,
      status: targetTenant.status,
      planCode: targetTenant.planCode,
    },
    store: {
      id: targetStore.id,
      name: targetStore.name,
      code: targetStore.code,
      slug: targetStore.slug,
      defaultLocale: targetStore.defaultLocale,
      currency: targetStore.currency,
      timezone: targetStore.timezone,
    },
    entitlements: entitlementSummary.entitlements,
  };
}

export async function logoutSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) {
    return;
  }
  const tokenHash = hashSessionToken(rawToken);
  await prisma.session.updateMany({
    where: {
      tokenHash,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
}

export async function updateOwnPreferences(
  userId: string,
  input: UpdatePreferencesInput,
): Promise<{ preferredLocale: "en" | "hi" | "mr" }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive) {
    throw unauthenticatedError();
  }

  let nextPasswordHash: string | undefined;
  if (input.currentPassword && input.newPassword) {
    const valid = await verifyPassword(user.passwordHash, input.currentPassword);
    if (!valid) {
      throw businessRuleError("VALIDATION_ERROR", "Current password is incorrect");
    }
    nextPasswordHash = await hashPassword(input.newPassword);
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.preferredLocale !== undefined ? { preferredLocale: input.preferredLocale } : {}),
      ...(nextPasswordHash !== undefined ? { passwordHash: nextPasswordHash } : {}),
    },
  });

  return { preferredLocale: updated.preferredLocale };
}
