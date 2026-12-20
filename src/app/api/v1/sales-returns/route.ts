import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { createSalesReturn } from "@/modules/pos/return.service";
import { createSalesReturnSchema } from "@/modules/pos/sale.schema";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("pos:sales_return", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createSalesReturnSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await createSalesReturn({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
      ipAddress,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/sales-returns" });
  }
}
