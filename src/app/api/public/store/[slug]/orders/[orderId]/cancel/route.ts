import { NextRequest } from "next/server";
import { requireCustomerAuth } from "@/modules/online-store/customer-auth.service";
import {
  cancelCustomerOrderSchema,
  cancelCustomerStoreOrder,
} from "@/modules/online-store/customer-orders.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string; orderId: string }> },
) {
  try {
    assertSameOrigin(request);
    const { slug, orderId } = await context.params;
    const customer = await requireCustomerAuth(request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json().catch(() => ({}));
    const input = cancelCustomerOrderSchema.parse(body);

    const res = await cancelCustomerStoreOrder({
      slug,
      customerAccountId: customer.customerAccountId,
      orderId,
      idempotencyKey,
      reason: input.reason,
    });

    return apiSuccess(res.order, {
      status: res.statusCode,
      headers: res.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/public/store/[slug]/orders/[orderId]/cancel" });
  }
}
