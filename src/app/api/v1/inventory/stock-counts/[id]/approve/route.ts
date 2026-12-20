import { NextRequest } from "next/server";
import { z } from "zod";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { approveStockCountSchema } from "@/modules/inventory/inventory.schema";
import { approveStockCountSession } from "@/modules/inventory/stock-count.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

const idParamSchema = z.string().uuid("Invalid stock count ID");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("inventory:approve_count", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const { id } = await context.params;
    const sessionId = idParamSchema.parse(id);
    const rawBody = await request.text();
    const parsedBody = rawBody.trim() ? JSON.parse(rawBody) : {};
    const input = approveStockCountSchema.parse(parsedBody);
    const canViewCost = hasPermission(auth.role, "product:view_cost");
    const { ipAddress } = getClientMeta(request);

    const result = await approveStockCountSession({
      storeId: auth.storeId,
      sessionId,
      actorUserId: auth.userId,
      idempotencyKey,
      notes: input.notes ?? null,
      canViewCost,
      ipAddress,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/inventory/stock-counts/[id]/approve" });
  }
}
