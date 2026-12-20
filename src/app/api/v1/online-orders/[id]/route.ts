import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requireMerchantContext } from "@/modules/auth/session";
import { getMerchantOnlineOrderDetail } from "@/modules/online-orders/merchant-orders.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireMerchantContext("pos:sell", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const { id } = await context.params;
    const order = await getMerchantOnlineOrderDetail({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
      orderId: id,
    });
    return apiSuccess(order);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/online-orders/[id]" });
  }
}
