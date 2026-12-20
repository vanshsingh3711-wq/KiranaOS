import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { listStoreUnits } from "@/modules/catalog/category.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const units = await listStoreUnits(auth.storeId);
    return apiSuccess(units);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/units" });
  }
}
