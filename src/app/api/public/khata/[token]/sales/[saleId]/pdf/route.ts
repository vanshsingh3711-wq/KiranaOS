import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getPassbookCookieName,
  getPublicPassbookSaleDetail,
} from "@/modules/customers/passbook.service";
import { buildSaleInvoicePdf } from "@/modules/reports/pdf-exporter";
import { handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid sale ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string; saleId: string }> },
) {
  try {
    const { token, saleId } = await context.params;
    const parsedSaleId = idSchema.parse(saleId);
    const unlockCookie = request.cookies.get(getPassbookCookieName(token))?.value;

    const sale = await getPublicPassbookSaleDetail({
      token,
      saleId: parsedSaleId,
      unlockCookieValue: unlockCookie,
    });

    const pdfBuffer = await buildSaleInvoicePdf(sale);
    const safeInvoice = (sale.invoiceNumber || sale.id).replace(/[^a-z0-9_-]/gi, "-");

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="kiranaos-invoice-${safeInvoice}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/khata/[token]/sales/[saleId]/pdf" });
  }
}
