import { NextRequest } from "next/server";
import { z } from "zod";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { getStockCountSession } from "@/modules/inventory/stock-count.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idParamSchema = z.string().uuid("Invalid stock count ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("product:read", request);
    const { id } = await context.params;
    const sessionId = idParamSchema.parse(id);
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const session = await getStockCountSession(auth.storeId, sessionId, canViewCost);
    return apiSuccess(session);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/inventory/stock-counts/[id]" });
  }
}
