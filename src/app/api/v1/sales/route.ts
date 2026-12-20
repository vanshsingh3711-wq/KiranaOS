import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { createSaleSchema, listSalesQuerySchema } from "@/modules/pos/sale.schema";
import { createSale, listSales } from "@/modules/pos/sale.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { resolveRequestBaseUrl } from "@/shared/api/request-url";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("pos:sell", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listSalesQuerySchema.parse(rawQuery);

    const result = await listSales(auth.storeId, query);
    return apiSuccess(result.items, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/sales" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("pos:sell", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createSaleSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await createSale({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
      ipAddress,
      baseUrl: resolveRequestBaseUrl(request),
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/sales" });
  }
}
