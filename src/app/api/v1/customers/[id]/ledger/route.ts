import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { listCustomerLedger } from "@/modules/customers/customer.queries";
import { customerLedgerQuerySchema } from "@/modules/customers/customer.schema";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid customer ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("customer:read_write", request);
    const { id } = await context.params;
    const customerId = idSchema.parse(id);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = customerLedgerQuerySchema.parse(rawQuery);

    const result = await listCustomerLedger(auth.storeId, customerId, query);

    if (query.format === "csv" && "csv" in result && result.csv) {
      const slug = (result.customerName ?? "customer")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
      return new NextResponse(result.csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="udhaar-${slug || "statement"}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return apiSuccess(result.items, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/customers/[id]/ledger" });
  }
}
