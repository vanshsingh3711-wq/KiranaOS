import type { PlanCode, SubscriptionStatus, UserRole } from "@prisma/client";
import type { DbClient, DbTransactionClient } from "@/shared/db/prisma";
import { forbiddenError } from "@/shared/errors/domain-error";

export const FEATURE_KEYS = {
  ONLINE_STORE: "online_store",
  MAX_STORES: "max_stores",
  MULTI_STORE: "multi_store",
  WHATSAPP_AUTO: "whatsapp_auto",
} as const;

export type FeatureKey = (typeof FEATURE_KEYS)[keyof typeof FEATURE_KEYS] | (string & {});

export interface TenantEntitlementSummary {
  subscriptionStatus: SubscriptionStatus | null;
  entitlements: string[];
  entitlementLimits: Record<string, number | null>;
}

export async function provisionTenantDefaults(
  tx: DbTransactionClient,
  params: {
    tenantId: string;
    planCode?: PlanCode;
    maxStoresLimit?: number | null;
  },
): Promise<void> {
  const planCode = params.planCode ?? "CORE";

  await tx.tenantSettings.upsert({
    where: { tenantId: params.tenantId },
    update: {},
    create: {
      tenantId: params.tenantId,
      reservationTtlMinutes: 30,
      allowStorefrontCustomDomain: false,
    },
  });

  const existingSub = await tx.subscription.findFirst({
    where: { tenantId: params.tenantId },
    select: { id: true },
  });
  if (!existingSub) {
    await tx.subscription.create({
      data: {
        tenantId: params.tenantId,
        planCode,
        status: "ACTIVE",
      },
    });
  }

  await tx.featureEntitlement.upsert({
    where: {
      tenantId_featureKey: {
        tenantId: params.tenantId,
        featureKey: FEATURE_KEYS.ONLINE_STORE,
      },
    },
    update: {},
    create: {
      tenantId: params.tenantId,
      featureKey: FEATURE_KEYS.ONLINE_STORE,
      enabled: planCode === "CORE_ONLINE",
      limitValue: null,
    },
  });

  await tx.featureEntitlement.upsert({
    where: {
      tenantId_featureKey: {
        tenantId: params.tenantId,
        featureKey: FEATURE_KEYS.MAX_STORES,
      },
    },
    update: {},
    create: {
      tenantId: params.tenantId,
      featureKey: FEATURE_KEYS.MAX_STORES,
      enabled: true,
      limitValue: params.maxStoresLimit ?? null,
    },
  });
}

export async function ensureUserStoreMembership(
  tx: DbTransactionClient,
  params: {
    tenantId: string;
    userId: string;
    storeId: string;
    role: UserRole;
    isActive?: boolean;
  },
): Promise<{ membershipId: string }> {
  const isActive = params.isActive ?? true;
  const membership = await tx.userMembership.upsert({
    where: {
      tenantId_userId: {
        tenantId: params.tenantId,
        userId: params.userId,
      },
    },
    update: {
      role: params.role,
      isActive,
    },
    create: {
      tenantId: params.tenantId,
      userId: params.userId,
      role: params.role,
      isActive,
      isDefault: true,
    },
    select: { id: true },
  });

  await tx.storeMembership.upsert({
    where: {
      membershipId_storeId: {
        membershipId: membership.id,
        storeId: params.storeId,
      },
    },
    update: {
      isActive,
    },
    create: {
      tenantId: params.tenantId,
      membershipId: membership.id,
      storeId: params.storeId,
      isActive,
    },
  });

  return { membershipId: membership.id };
}

export async function resolveTenantEntitlements(
  db: DbClient,
  tenantId: string,
): Promise<TenantEntitlementSummary> {
  const [subscription, rows] = await Promise.all([
    db.subscription.findFirst({
      where: { tenantId },
      orderBy: [{ createdAt: "desc" }],
      select: { status: true },
    }),
    db.featureEntitlement.findMany({
      where: { tenantId },
      select: { featureKey: true, enabled: true, limitValue: true },
    }),
  ]);

  const entitlements: string[] = [];
  const entitlementLimits: Record<string, number | null> = {};

  for (const row of rows) {
    if (row.enabled) {
      entitlements.push(row.featureKey);
      entitlementLimits[row.featureKey] = row.limitValue;
    }
  }

  return {
    subscriptionStatus: subscription?.status ?? null,
    entitlements,
    entitlementLimits,
  };
}

export function hasEntitlement(
  ctx: { entitlements: ReadonlyArray<string> },
  featureKey: FeatureKey,
): boolean {
  return ctx.entitlements.includes(featureKey);
}

export function requireEntitlement(
  ctx: { entitlements: ReadonlyArray<string> },
  featureKey: FeatureKey,
): void {
  if (!hasEntitlement(ctx, featureKey)) {
    throw forbiddenError(
      `Your active store plan does not include the "${featureKey}" feature.`,
    );
  }
}
