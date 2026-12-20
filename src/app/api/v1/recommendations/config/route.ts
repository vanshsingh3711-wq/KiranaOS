import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requireAnyPermission, requirePermission } from "@/modules/auth/session";
import {
  getMerchantRecommendationConfig,
  updateMerchantRecommendationConfig,
  updateRecommendationConfigSchema,
} from "@/modules/recommendations/analytics.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAnyPermission(["store:settings", "product:read"], request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const data = await getMerchantRecommendationConfig({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
    });
    return apiSuccess(data);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/recommendations/config" });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("store:settings", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const { ipAddress } = getClientMeta(request);
    const body = updateRecommendationConfigSchema.parse(await request.json());
    const data = await updateMerchantRecommendationConfig(
      { tenantId: auth.tenantId, storeId: auth.storeId },
      body,
      auth.userId,
      ipAddress,
    );
    return apiSuccess(data);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/recommendations/config" });
  }
}
