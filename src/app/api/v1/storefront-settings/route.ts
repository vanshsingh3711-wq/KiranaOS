import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requireMerchantContext } from "@/modules/auth/session";
import {
  getStorefrontSettings,
  storefrontSettingsSchema,
  updateStorefrontSettings,
} from "@/modules/store/storefront-settings.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireMerchantContext("store:settings", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const settings = await getStorefrontSettings({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
    });
    return apiSuccess(settings);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/storefront-settings" });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireMerchantContext("store:settings", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const body = await request.json();
    const input = storefrontSettingsSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const updated = await updateStorefrontSettings({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
      actorUserId: auth.userId,
      input,
      ipAddress,
    });
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/storefront-settings" });
  }
}
