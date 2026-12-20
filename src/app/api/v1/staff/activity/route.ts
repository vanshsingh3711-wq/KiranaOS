import { NextRequest } from "next/server";
import { requireAnyPermission } from "@/modules/auth/session";
import { staffActivityQuerySchema } from "@/modules/staff/staff.schema";
import { getStaffActivitySummary } from "@/modules/staff/staff.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAnyPermission(["staff:manage", "audit:view"], request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = staffActivityQuerySchema.parse(rawQuery);
    const summary = await getStaffActivitySummary(auth.storeId, query);
    return apiSuccess(summary);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/staff/activity" });
  }
}
