import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requirePermission } from "@/modules/auth/session";
import { checkRecomputeRateLimit } from "@/modules/recommendations/analytics.service";
import { recomputeStoreRecommendations } from "@/modules/recommendations/compute-jobs.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("store:settings", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    checkRecomputeRateLimit(auth.storeId);

    const summary = await recomputeStoreRecommendations({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
    });
    return apiSuccess(summary);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/recommendations/recompute" });
  }
}
