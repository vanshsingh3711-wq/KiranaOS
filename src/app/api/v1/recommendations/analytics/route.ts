import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requireAnyPermission } from "@/modules/auth/session";
import {
  analyticsQuerySchema,
  getMerchantRecommendationAnalytics,
} from "@/modules/recommendations/analytics.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAnyPermission(["finance:view_pnl", "store:settings"], request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = analyticsQuerySchema.parse(sp);
    const data = await getMerchantRecommendationAnalytics(
      { tenantId: auth.tenantId, storeId: auth.storeId },
      query,
    );
    return apiSuccess(data);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/recommendations/analytics" });
  }
}
