import { NextRequest } from "next/server";
import { requireAnyPermission, requirePermission } from "@/modules/auth/session";
import { ownerTransactionSchema } from "@/modules/cashbook/register.schema";
import {
  listOwnerTransactions,
  recordOwnerTransaction,
} from "@/modules/cashbook/register.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAnyPermission(
      ["cashbook:owner_equity", "finance:view_pnl"],
      request,
    );
    const items = await listOwnerTransactions(auth.storeId);
    return apiSuccess({ items });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/cashbook/owner-transactions" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("cashbook:owner_equity", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = ownerTransactionSchema.parse(body);

    const result = await recordOwnerTransaction({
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
    return handleApiError(err, { route: "POST /api/v1/cashbook/owner-transactions" });
  }
}
