import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  createSupplierSchema,
  listSuppliersQuerySchema,
} from "@/modules/suppliers/supplier.schema";
import { createSupplier, listSuppliers } from "@/modules/suppliers/supplier.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("supplier:read_write", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listSuppliersQuerySchema.parse(rawQuery);

    const result = await listSuppliers(auth.storeId, query);
    return apiSuccess(
      { items: result.items, summary: result.summary },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/suppliers" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("supplier:read_write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createSupplierSchema.parse(body);

    const result = await createSupplier({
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
    return handleApiError(err, { route: "POST /api/v1/suppliers" });
  }
}
