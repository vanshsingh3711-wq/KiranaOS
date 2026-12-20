import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requireMerchantContext } from "@/modules/auth/session";
import {
  cancelMerchantOrder,
  rejectOrCancelOrderSchema,
} from "@/modules/online-orders/merchant-orders.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requireMerchantContext("pos:void_sale", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const { id } = await context.params;
    const body = await request.json();
    const input = rejectOrCancelOrderSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const order = await cancelMerchantOrder({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
      orderId: id,
      actorUserId: auth.userId,
      reason: input.reason,
      ipAddress,
    });

    return apiSuccess(order);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/online-orders/[id]/cancel" });
  }
}
