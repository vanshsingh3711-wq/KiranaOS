import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { generateManagementPnl, pnlQuerySchema } from "@/modules/accounting/pnl.service";
import { buildPnlPdf } from "@/modules/reports/pdf-exporter";
import { handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("finance:view_pnl", request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = pnlQuerySchema.parse(rawQuery);

    const report = await generateManagementPnl(auth.storeId, query);
    const pdfBuffer = await buildPnlPdf(report);
    const filename = `kiranaos-pnl_${report.period.fromDate}_to_${report.period.toDate}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/reports/pnl/pdf" });
  }
}
