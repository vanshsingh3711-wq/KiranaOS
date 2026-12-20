import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  createPurchaseSchema,
  listPurchasesQuerySchema,
} from "@/modules/purchases/purchase.schema";
import {
  createPurchaseReceipt,
  listPurchases,
} from "@/modules/purchases/purchase.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("purchase:write", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listPurchasesQuerySchema.parse(rawQuery);

    const result = await listPurchases(auth.storeId, query);
    return apiSuccess(result.items, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/purchases" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("purchase:write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createPurchaseSchema.parse(body);

    const result = await createPurchaseReceipt({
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
    return handleApiError(err, { route: "POST /api/v1/purchases" });
  }
}
