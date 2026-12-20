import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { reverseCustomerPaymentSchema } from "@/modules/customers/customer.schema";
import { reverseCustomerPayment } from "@/modules/customers/payment.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; paymentId: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("pos:void_sale", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const { id, paymentId } = await context.params;
    const customerId = idSchema.parse(id);
    const validPaymentId = idSchema.parse(paymentId);
    const body = await request.json();
    const input = reverseCustomerPaymentSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await reverseCustomerPayment({
      storeId: auth.storeId,
      customerId,
      paymentId: validPaymentId,
      actorUserId: auth.userId,
      idempotencyKey,
      reason: input.reason,
      ipAddress,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, {
      route: "POST /api/v1/customers/[id]/payments/[paymentId]/void",
    });
  }
}
