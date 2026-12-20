import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { generateManagementPnl, pnlQuerySchema } from "@/modules/accounting/pnl.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("finance:view_pnl", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = pnlQuerySchema.parse(rawQuery);

    const report = await generateManagementPnl(auth.storeId, query);
    return apiSuccess(report);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/reports/pnl" });
  }
}
