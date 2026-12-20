import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requireMerchantContext } from "@/modules/auth/session";
import {
  deliverMerchantOrder,
  deliverOrderSchema,
} from "@/modules/online-orders/fulfillment.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requireMerchantContext("pos:sell", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const input = deliverOrderSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const res = await deliverMerchantOrder({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
      orderId: id,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
      ipAddress,
    });

    return apiSuccess(res.order, {
      status: res.statusCode,
      headers: res.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/online-orders/[id]/deliver" });
  }
}
