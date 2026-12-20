import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { getPurchaseById } from "@/modules/purchases/purchase.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid purchase ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("purchase:write", request);
    const { id } = await context.params;
    const purchaseId = idSchema.parse(id);

    const purchase = await getPurchaseById(auth.storeId, purchaseId);
    return apiSuccess(purchase);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/purchases/[id]" });
  }
}
