import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { discardHeldSale } from "@/modules/pos/sale.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid sale ID");

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("pos:sell", request);
    const { id } = await context.params;
    const saleId = idSchema.parse(id);

    const result = await discardHeldSale(auth.storeId, saleId);
    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err, { route: "DELETE /api/v1/sales/[id]/hold" });
  }
}
