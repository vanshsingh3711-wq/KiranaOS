import { NextRequest } from "next/server";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { listStockMovements } from "@/modules/inventory/inventory.queries";
import { movementsQuerySchema } from "@/modules/inventory/inventory.schema";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = movementsQuerySchema.parse(rawQuery);
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const result = await listStockMovements(auth.storeId, query, canViewCost);
    return apiSuccess(result.items, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/inventory/movements" });
  }
}
