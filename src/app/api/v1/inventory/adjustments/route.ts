import { NextRequest } from "next/server";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { stockAdjustmentSchema } from "@/modules/inventory/inventory.schema";
import { recordStockAdjustment } from "@/modules/inventory/inventory.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("inventory:adjust", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = stockAdjustmentSchema.parse(body);
    const canViewCost = hasPermission(auth.role, "product:view_cost");
    const { ipAddress } = getClientMeta(request);

    const result = await recordStockAdjustment({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
      canViewCost,
      ipAddress,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/inventory/adjustments" });
  }
}
