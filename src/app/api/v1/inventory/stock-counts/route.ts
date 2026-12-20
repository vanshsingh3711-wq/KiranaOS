import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  createStockCountSchema,
  stockCountsQuerySchema,
} from "@/modules/inventory/inventory.schema";
import {
  createStockCountSession,
  listStockCountSessions,
} from "@/modules/inventory/stock-count.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = stockCountsQuerySchema.parse(rawQuery);

    const result = await listStockCountSessions(auth.storeId, query);
    return apiSuccess(result.items, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/inventory/stock-counts" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("inventory:adjust", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createStockCountSchema.parse(body);

    const result = await createStockCountSession({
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
    return handleApiError(err, { route: "POST /api/v1/inventory/stock-counts" });
  }
}
