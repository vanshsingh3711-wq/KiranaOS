import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  createBranchStore,
  createBranchStoreSchema,
  getConsolidatedBusinessHub,
} from "@/modules/store/multistore.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { forbiddenError } from "@/shared/errors/domain-error";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("finance:view_pnl", request);
    const hub = await getConsolidatedBusinessHub(auth.storeId, auth.tenantId);
    return apiSuccess(hub);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/stores" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("store:settings", request);
    if (auth.role !== "OWNER") {
      throw forbiddenError("Only Business Owners can provision additional branch stores");
    }
    const idempotencyKey = requireIdempotencyKey(request.headers.get("Idempotency-Key"));
    const body = await request.json();
    const input = createBranchStoreSchema.parse(body);

    const { statusCode, data } = await createBranchStore({
      currentStoreId: auth.storeId,
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
    });

    return apiSuccess(data, { status: statusCode });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/stores" });
  }
}
