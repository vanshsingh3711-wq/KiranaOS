import { NextRequest } from "next/server";
import { requireAuth } from "@/modules/auth/session";
import { dashboardQuerySchema, getDashboardData } from "@/modules/dashboard/dashboard.queries";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = dashboardQuerySchema.parse(rawQuery);
    const data = await getDashboardData(auth, query);
    return apiSuccess(data);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/dashboard" });
  }
}
