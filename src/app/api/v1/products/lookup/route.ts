import { NextRequest } from "next/server";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { lookupProductsForPos } from "@/modules/catalog/product.queries";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const q = request.nextUrl.searchParams.get("q") ?? request.nextUrl.searchParams.get("search") ?? "";
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const result = await lookupProductsForPos(auth.storeId, q, canViewCost);
    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/products/lookup" });
  }
}
