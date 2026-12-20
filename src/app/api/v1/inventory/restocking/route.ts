import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  createDraftPoFromRestock,
  createRestockPoSchema,
  getSmartRestockingPlan,
  restockQuerySchema,
} from "@/modules/inventory/restocking.queries";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const raw = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = restockQuerySchema.parse(raw);

    const plan = await getSmartRestockingPlan(auth.storeId, { leadDays: query.leadDays });
    return apiSuccess(plan);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/inventory/restocking" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("purchase:write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("Idempotency-Key"));
    const body = await request.json();
    const input = createRestockPoSchema.parse(body);

    const { statusCode, data } = await createDraftPoFromRestock({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
    });

    return apiSuccess(data, { status: statusCode });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/inventory/restocking" });
  }
}
