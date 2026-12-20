import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { saveStockCountItemsSchema } from "@/modules/inventory/inventory.schema";
import { saveStockCountItems } from "@/modules/inventory/stock-count.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idParamSchema = z.string().uuid("Invalid stock count ID");

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("inventory:adjust", request);
    const { id } = await context.params;
    const sessionId = idParamSchema.parse(id);
    const body = await request.json();
    const input = saveStockCountItemsSchema.parse(body);

    const result = await saveStockCountItems({
      storeId: auth.storeId,
      sessionId,
      input,
    });
    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/inventory/stock-counts/[id]/items" });
  }
}
