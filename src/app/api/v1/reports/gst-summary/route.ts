import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { pnlQuerySchema } from "@/modules/accounting/pnl.service";
import {
  buildGstr1HsnCsv,
  buildGstr1PortalJson,
  generateGstFilingReport,
} from "@/modules/reports/gst-filing.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const downloadModeSchema = z
  .enum(["json", "gstr1-json", "gstr3b-json", "gstr1-csv"])
  .optional()
  .default("json");

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("finance:view_pnl", request);
    const raw = Object.fromEntries(request.nextUrl.searchParams.entries());
    const download = downloadModeSchema.parse(raw.download);
    const query = pnlQuerySchema.parse(raw);

    const report = await generateGstFilingReport(auth.storeId, query);
    const rangeTag = `${report.period.fromDate}_to_${report.period.toDate}`;

    if (download === "gstr1-json") {
      return new NextResponse(buildGstr1PortalJson(report), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="kiranaos-gstr1-${rangeTag}.json"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (download === "gstr3b-json") {
      return new NextResponse(
        JSON.stringify(
          {
            gstin: report.store.gstin || "UNREGISTERED",
            period: report.period,
            gstr3b: report.gstr3b,
            disclaimer: report.disclaimer,
          },
          null,
          2,
        ),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="kiranaos-gstr3b-${rangeTag}.json"`,
            "Cache-Control": "no-store",
          },
        },
      );
    }

    if (download === "gstr1-csv") {
      return new NextResponse(buildGstr1HsnCsv(report), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="kiranaos-gstr1-hsn-${rangeTag}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return apiSuccess(report);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/reports/gst-summary" });
  }
}
