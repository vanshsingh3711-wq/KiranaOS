import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requireMerchantContext } from "@/modules/auth/session";
import {
  dispatchMerchantOrder,
  dispatchOrderSchema,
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
    const auth = await requireMerchantContext("pos:sell", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const input = dispatchOrderSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const order = await dispatchMerchantOrder({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
      orderId: id,
      actorUserId: auth.userId,
      assignedDeliveryNote: input.assignedDeliveryNote,
      ipAddress,
    });

    return apiSuccess(order);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/online-orders/[id]/dispatch" });
  }
}
