import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { completeHeldSaleSchema } from "@/modules/pos/sale.schema";
import { completeHeldSale } from "@/modules/pos/sale.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { resolveRequestBaseUrl } from "@/shared/api/request-url";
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
    const auth = await requirePermission("pos:sell", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const { id } = await context.params;
    const saleId = idSchema.parse(id);
    const body = await request.json();
    const input = completeHeldSaleSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await completeHeldSale({
      storeId: auth.storeId,
      saleId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
      ipAddress,
      baseUrl: resolveRequestBaseUrl(request),
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/sales/[id]/complete" });
  }
}
