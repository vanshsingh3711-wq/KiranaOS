import { NextRequest } from "next/server";
import { requireAuth } from "@/modules/auth/session";
import { reportQuerySchema, runReportQuery } from "@/modules/reports/reports.queries";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ reportType: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { reportType } = await context.params;
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = reportQuerySchema.parse(rawQuery);

    const result = await runReportQuery(auth, reportType, query);
    return apiSuccess(
      {
        reportType: result.reportType,
        title: result.title,
        description: result.description,
        supportsDateRange: result.supportsDateRange,
        period: result.period,
        columns: result.columns,
        rows: result.rows,
        summary: result.summary,
      },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/reports/[reportType]" });
  }
}
