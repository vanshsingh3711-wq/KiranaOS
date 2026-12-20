import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/modules/auth/session";
import { buildUtf8BomCsv, safeCsvFilename } from "@/modules/reports/csv-exporter";
import { reportQuerySchema, runReportQuery } from "@/modules/reports/reports.queries";
import { buildMultiSheetReportXlsx, safeXlsxFilename } from "@/modules/reports/xlsx-exporter";
import { handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const exportFormatSchema = z.enum(["csv", "xlsx"]).optional().default("csv");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ reportType: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { reportType } = await context.params;
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const format = exportFormatSchema.parse(rawQuery.format);
    const query = reportQuerySchema.parse(rawQuery);

    const result = await runReportQuery(auth, reportType, query, { exportAll: true });

    if (format === "xlsx") {
      const xlsxBuffer = await buildMultiSheetReportXlsx(result);
      const filename = safeXlsxFilename(
        result.reportType,
        result.supportsDateRange ? result.period.fromDate : undefined,
        result.supportsDateRange ? result.period.toDate : undefined,
      );

      return new NextResponse(new Uint8Array(xlsxBuffer), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const csv = buildUtf8BomCsv(result.columns, result.rows);
    const filename = safeCsvFilename(
      result.reportType,
      result.supportsDateRange ? result.period.fromDate : undefined,
      result.supportsDateRange ? result.period.toDate : undefined,
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/reports/[reportType]/export" });
  }
}
