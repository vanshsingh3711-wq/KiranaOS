import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { updatePurchaseOrderStatusSchema } from "@/modules/purchases/po.schema";
import { transitionPurchaseOrderStatus } from "@/modules/purchases/po.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid purchase order ID");

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("purchase:write", request);
    const { id } = await context.params;
    const purchaseOrderId = idSchema.parse(id);
    const body = await request.json();
    const input = updatePurchaseOrderStatusSchema.parse(body);

    const updated = await transitionPurchaseOrderStatus({
      storeId: auth.storeId,
      purchaseOrderId,
      input,
    });
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/purchase-orders/[id]/status" });
  }
}
