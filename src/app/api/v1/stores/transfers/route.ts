import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  executeInterStoreTransfer,
  interStoreTransferSchema,
  listStoreTransfers,
} from "@/modules/store/multistore.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("inventory:adjust", request);
    const transfers = await listStoreTransfers(auth.storeId, auth.tenantId);
    return apiSuccess(transfers);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/stores/transfers" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("inventory:adjust", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("Idempotency-Key"));
    const body = await request.json();
    const input = interStoreTransferSchema.parse(body);

    const { statusCode, data } = await executeInterStoreTransfer({
      currentStoreId: auth.storeId,
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
    });

    return apiSuccess(data, { status: statusCode });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/stores/transfers" });
  }
}
