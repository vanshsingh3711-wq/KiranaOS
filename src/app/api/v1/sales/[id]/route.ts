import { NextRequest } from "next/server";
import { z } from "zod";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { getSaleById } from "@/modules/pos/sale.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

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
    return apiSuccess(sale);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/sales/[id]" });
  }
}
