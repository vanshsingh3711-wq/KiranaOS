import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  createPurchaseOrderSchema,
  listPurchaseOrdersQuerySchema,
} from "@/modules/purchases/po.schema";
import {
  createPurchaseOrder,
  listPurchaseOrders,
} from "@/modules/purchases/po.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("purchase:write", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listPurchaseOrdersQuerySchema.parse(rawQuery);

    const result = await listPurchaseOrders(auth.storeId, query);
    return apiSuccess(result.items, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/purchase-orders" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("purchase:write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createPurchaseOrderSchema.parse(body);

    const result = await createPurchaseOrder({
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
    return handleApiError(err, { route: "POST /api/v1/purchase-orders" });
  }
}
