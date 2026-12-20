import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { auditLogsQuerySchema, listAuditLogs } from "@/modules/audit/audit.queries";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("audit:view", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = auditLogsQuerySchema.parse(rawQuery);

    const result = await listAuditLogs(auth.storeId, query);
    return apiSuccess(
      { items: result.items, filters: result.filters },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/audit-logs" });
  }
}
