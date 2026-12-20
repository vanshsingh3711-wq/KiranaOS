import { NextRequest } from "next/server";
import { resolveTenantEntitlements } from "@/modules/auth/entitlements";
import { requireAuth } from "@/modules/auth/session";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { prisma } from "@/shared/db/prisma";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const [summary, store] = await Promise.all([
      resolveTenantEntitlements(prisma, auth.tenantId),
      prisma.store.findFirst({
        where: { id: auth.storeId, businessId: auth.tenantId },
        select: { storefrontEnabled: true, onlineOrderingEnabled: true, slug: true },
      }),
    ]);

    return apiSuccess({
      tenantId: auth.tenantId,
      planCode: auth.tenant.planCode,
      status: summary.subscriptionStatus ?? "ACTIVE",
      features: summary.entitlements,
      limits: summary.entitlementLimits,
      storefrontEnabled: store?.storefrontEnabled ?? false,
      onlineOrderingEnabled: store?.onlineOrderingEnabled ?? false,
      storefrontSlug: store?.slug ?? auth.store.slug,
    });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/tenant/entitlements" });
  }
}
