import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  createCustomerSchema,
  listCustomersQuerySchema,
} from "@/modules/customers/customer.schema";
import { createCustomer, listCustomers } from "@/modules/customers/customer.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("customer:read_write", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listCustomersQuerySchema.parse(rawQuery);

    const result = await listCustomers(auth.storeId, query);
    return apiSuccess(
      { items: result.items, summary: result.summary },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/customers" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("customer:read_write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createCustomerSchema.parse(body);

    const result = await createCustomer({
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
    return handleApiError(err, { route: "POST /api/v1/customers" });
  }
}
