import { createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import type { LocaleCode, PlanCode, TenantStatus, UserRole } from "@prisma/client";
import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import {
  assertPermission,
  getPermissionsForRole,
  hasPermission,
  type Permission,
} from "@/modules/auth/permissions";
import { prisma, type DbClient } from "@/shared/db/prisma";
import type { TenantDbScope } from "@/shared/db/tenant-tx";
import { forbiddenError, unauthenticatedError } from "@/shared/errors/domain-error";

export const SESSION_COOKIE_NAME = "kirana_session";

function getSessionTtlMs(): number {
  const hours = Number(process.env.SESSION_TTL_HOURS ?? "24");
  const validHours = Number.isFinite(hours) && hours > 0 ? hours : 24;
  return validHours * 60 * 60 * 1000;
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export interface AuthContext {
  sessionId: string;
  userId: string;
  tenantId: string;
  storeId: string;
  username: string;
  fullName: string;
  role: UserRole;
  preferredLocale: LocaleCode;
  maxDiscountPct: string;
  permissions: Permission[];
  entitlements: string[];
  entitlementLimits: Record<string, number | null>;
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: TenantStatus;
    planCode: PlanCode;
  };
  store: {
    id: string;
    name: string;
    code: string;
    slug: string;
    defaultLocale: LocaleCode;
    currency: string;
    timezone: string;
  };
}

export interface SessionClientMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export function getTenantScope(ctx: Pick<AuthContext, "tenantId" | "storeId">): TenantDbScope {
  return {
    tenantId: ctx.tenantId,
    storeId: ctx.storeId,
  };
}

export async function createSessionRecord(
  db: DbClient,
  params: { userId: string; storeId: string; tenantId?: string } & SessionClientMeta,
): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + getSessionTtlMs());

  await db.session.create({
    data: {
      ...(params.tenantId ? { tenantId: params.tenantId } : {}),
      userId: params.userId,
      storeId: params.storeId,
      tokenHash,
      expiresAt,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    },
  });

  return { rawToken, expiresAt };
}

export async function getAuthContextFromToken(rawToken: string): Promise<AuthContext | null> {
  if (!rawToken || rawToken.length < 16) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          userMemberships: {
            include: {
              storeMemberships: true,
            },
          },
        },
      },
      store: {
        include: {
          business: {
            include: {
              subscriptions: {
                orderBy: [{ createdAt: "desc" }],
                take: 1,
                select: { status: true },
              },
              featureEntitlements: {
                select: { featureKey: true, enabled: true, limitValue: true },
              },
            },
          },
        },
      },
    },
  });

  if (!session) {
    return null;
  }
  if (session.revokedAt !== null || session.expiresAt.getTime() <= Date.now()) {
    return null;
  }
  if (!session.user.isActive || !session.store.isActive) {
    return null;
  }

  const tenant = session.store.business;
  if (session.tenantId !== tenant.id || tenant.status !== "ACTIVE") {
    return null;
  }

  const membership = session.user.userMemberships.find(
    (m) => m.tenantId === tenant.id && m.isActive,
  );
  if (!membership) {
    return null;
  }

  const storeMembership = membership.storeMemberships.find(
    (sm) => sm.storeId === session.store.id,
  );
  if (storeMembership && !storeMembership.isActive) {
    return null;
  }
  if (!storeMembership && membership.role !== "OWNER") {
    return null;
  }

  const subscriptionStatus = tenant.subscriptions[0]?.status ?? null;
  if (subscriptionStatus === "SUSPENDED" || subscriptionStatus === "CANCELLED") {
    return null;
  }

  const entitlements: string[] = [];
  const entitlementLimits: Record<string, number | null> = {};
  for (const row of tenant.featureEntitlements) {
    if (row.enabled) {
      entitlements.push(row.featureKey);
      entitlementLimits[row.featureKey] = row.limitValue;
    }
  }

  const effectiveRole = storeMembership?.roleOverride ?? membership.role;

  return {
    sessionId: session.id,
    userId: session.user.id,
    tenantId: tenant.id,
    storeId: session.store.id,
    username: session.user.username,
    fullName: session.user.fullName,
    role: effectiveRole,
    preferredLocale: session.user.preferredLocale,
    maxDiscountPct: session.user.maxDiscountPct.toFixed(2),
    permissions: getPermissionsForRole(effectiveRole),
    entitlements,
    entitlementLimits,
    tenant: {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      status: tenant.status,
      planCode: tenant.planCode,
    },
    store: {
      id: session.store.id,
      name: session.store.name,
      code: session.store.code,
      slug: session.store.slug,
      defaultLocale: session.store.defaultLocale,
      currency: session.store.currency,
      timezone: session.store.timezone,
    },
  };
}

export const getServerAuthContext = cache(async (): Promise<AuthContext | null> => {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) {
    return null;
  }
  return getAuthContextFromToken(rawToken);
});

export async function requireAuth(request?: NextRequest): Promise<AuthContext> {
  const rawToken = request
    ? request.cookies.get(SESSION_COOKIE_NAME)?.value
    : (await cookies()).get(SESSION_COOKIE_NAME)?.value;

  if (!rawToken) {
    throw unauthenticatedError();
  }

  const ctx = await getAuthContextFromToken(rawToken);
  if (!ctx) {
    throw unauthenticatedError("Session expired or revoked");
  }
  return ctx;
}

export async function requirePermission(
  permission: Permission,
  request?: NextRequest,
): Promise<AuthContext> {
  const ctx = await requireAuth(request);
  assertPermission(ctx.role, permission);
  return ctx;
}

export async function requireMerchantContext(
  permission?: Permission,
  request?: NextRequest,
): Promise<AuthContext> {
  const ctx = await requireAuth(request);
  if (permission) {
    assertPermission(ctx.role, permission);
  }
  return ctx;
}

export async function requireAnyPermission(
  permissions: ReadonlyArray<Permission>,
  request?: NextRequest,
): Promise<AuthContext> {
  const ctx = await requireAuth(request);
  if (!permissions.some((p) => hasPermission(ctx.role, p))) {
    throw forbiddenError(`Role ${ctx.role} lacks required permissions`);
  }
  return ctx;
}

export function setSessionCookie(
  response: NextResponse,
  rawToken: string,
  expiresAt: Date,
): void {
  const isSecure =
    process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE === "true";

  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    secure: isSecure,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
