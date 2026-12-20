import { NextRequest } from "next/server";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { listInventoryBatches } from "@/modules/inventory/inventory.queries";
import { batchesQuerySchema } from "@/modules/inventory/inventory.schema";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = batchesQuerySchema.parse(rawQuery);
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const result = await listInventoryBatches(auth.storeId, query, canViewCost);
    return apiSuccess(
      {
        items: result.items,
        todayIso: result.todayIso,
        expiryAlertDays: result.expiryAlertDays,
      },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/inventory/batches" });
  }
}
