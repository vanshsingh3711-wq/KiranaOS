import { NextRequest } from "next/server";
import {
  checkoutSchema,
  checkoutStorefrontCart,
} from "@/modules/online-store/checkout.service";
import { requireCustomerAuth } from "@/modules/online-store/customer-auth.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    assertSameOrigin(request);
    const { slug } = await context.params;
    const customer = await requireCustomerAuth(request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = checkoutSchema.parse(body);

    const result = await checkoutStorefrontCart({
      slug,
      customerAccountId: customer.customerAccountId,
      idempotencyKey,
      input,
    });

    return apiSuccess(result.order, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/public/store/[slug]/checkout" });
  }
}
