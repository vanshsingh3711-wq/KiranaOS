import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { getSaleById } from "@/modules/pos/sale.service";
import { buildSaleInvoicePdf } from "@/modules/reports/pdf-exporter";
import { handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid sale ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("pos:sell", request);
    const { id } = await context.params;
    const saleId = idSchema.parse(id);
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const sale = await getSaleById(auth.storeId, saleId, canViewCost);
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
    return handleApiError(err, { route: "GET /api/v1/sales/[id]/pdf" });
  }
}
