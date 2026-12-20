import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { voidSaleSchema } from "@/modules/pos/sale.schema";
import { voidCompletedSale } from "@/modules/pos/void.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid sale ID");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("pos:void_sale", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const { id } = await context.params;
    const saleId = idSchema.parse(id);
    const body = await request.json();
    const input = voidSaleSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await voidCompletedSale({
      storeId: auth.storeId,
      saleId,
      actorUserId: auth.userId,
      idempotencyKey,
      reason: input.reason,
      ipAddress,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/sales/[id]/void" });
  }
}
