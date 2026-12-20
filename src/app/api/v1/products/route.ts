import { NextRequest } from "next/server";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { listProducts } from "@/modules/catalog/product.queries";
import { createProductSchema, listProductsQuerySchema } from "@/modules/catalog/product.schema";
import { createProduct } from "@/modules/catalog/product.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listProductsQuerySchema.parse(rawQuery);
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const result = await listProducts(auth.storeId, query, canViewCost);
    return apiSuccess(result.items, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/products" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("product:write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createProductSchema.parse(body);
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const result = await createProduct({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
      canViewCost,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/products" });
  }
}
