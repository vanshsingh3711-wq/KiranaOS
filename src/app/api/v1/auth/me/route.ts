import { NextRequest } from "next/server";
import { requireAuth } from "@/modules/auth/session";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    return apiSuccess({
      user: {
        id: auth.userId,
        fullName: auth.fullName,
        username: auth.username,
        role: auth.role,
        preferredLocale: auth.preferredLocale,
        maxDiscountPct: auth.maxDiscountPct,
        permissions: auth.permissions,
      },
      tenant: auth.tenant,
      store: auth.store,
      entitlements: auth.entitlements,
    });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/auth/me" });
  }
}
