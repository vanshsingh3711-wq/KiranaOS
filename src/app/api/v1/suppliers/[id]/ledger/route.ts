import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { supplierLedgerQuerySchema } from "@/modules/suppliers/supplier.schema";
import { listSupplierLedger } from "@/modules/suppliers/supplier.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid supplier ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("supplier:read_write", request);
    const { id } = await context.params;
    const supplierId = idSchema.parse(id);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = supplierLedgerQuerySchema.parse(rawQuery);

    const result = await listSupplierLedger(auth.storeId, supplierId, query);
    return apiSuccess(result.items, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/suppliers/[id]/ledger" });
  }
}
