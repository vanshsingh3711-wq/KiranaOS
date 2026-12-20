import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { verifyIntegrity } from "@/modules/accounting/reconciliation.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("finance:view_pnl", request);
    const report = await verifyIntegrity(auth.storeId);
    return apiSuccess(report);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/finance/reconciliation" });
  }
}
