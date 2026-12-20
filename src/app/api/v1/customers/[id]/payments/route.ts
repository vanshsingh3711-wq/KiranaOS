import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { recordCustomerPaymentSchema } from "@/modules/customers/customer.schema";
import { recordCustomerPayment } from "@/modules/customers/payment.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { resolveRequestBaseUrl } from "@/shared/api/request-url";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid customer ID");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("customer:read_write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const { id } = await context.params;
    const customerId = idSchema.parse(id);
    const body = await request.json();
    const input = recordCustomerPaymentSchema.parse(body);

    const result = await recordCustomerPayment({
      storeId: auth.storeId,
      customerId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
      baseUrl: resolveRequestBaseUrl(request),
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/customers/[id]/payments" });
  }
}
