import { NextRequest } from "next/server";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { listInventoryBalances } from "@/modules/inventory/inventory.queries";
import { balancesQuerySchema } from "@/modules/inventory/inventory.schema";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = balancesQuerySchema.parse(rawQuery);
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const result = await listInventoryBalances(auth.storeId, query, canViewCost);
    return apiSuccess(
      { items: result.items, summary: result.summary },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/inventory/balances" });
  }
}
