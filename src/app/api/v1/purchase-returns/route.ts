import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { createPurchaseReturn } from "@/modules/purchases/purchase-return.service";
import { createPurchaseReturnSchema } from "@/modules/purchases/purchase.schema";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("purchase:write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createPurchaseReturnSchema.parse(body);

    const result = await createPurchaseReturn({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/purchase-returns" });
  }
}
