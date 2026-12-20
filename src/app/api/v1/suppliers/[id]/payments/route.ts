import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { recordSupplierPayment } from "@/modules/suppliers/supplier-payment.service";
import { recordSupplierPaymentSchema } from "@/modules/suppliers/supplier.schema";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid supplier ID");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("supplier:pay", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const { id } = await context.params;
    const supplierId = idSchema.parse(id);
    const body = await request.json();
    const input = recordSupplierPaymentSchema.parse(body);

    const result = await recordSupplierPayment({
      storeId: auth.storeId,
      supplierId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/suppliers/[id]/payments" });
  }
}
