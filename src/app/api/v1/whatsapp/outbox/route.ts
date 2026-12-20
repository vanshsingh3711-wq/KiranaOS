import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import {
  createWhatsAppOutboxEntry,
  createWhatsAppOutboxSchema,
  listWhatsAppOutbox,
} from "@/modules/whatsapp/whatsapp.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { resolveRequestBaseUrl } from "@/shared/api/request-url";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

const listQuerySchema = z.object({
  customerId: z.string().uuid().optional(),
  saleId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export async function GET(request: NextRequest) {
  try {
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listQuerySchema.parse(rawQuery);
    const permission = query.customerId && !query.saleId ? "customer:read_write" : "pos:sell";
    const auth = await requirePermission(permission, request);

    const entries = await listWhatsAppOutbox(auth.storeId, query);
    return apiSuccess(entries);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/whatsapp/outbox" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("Idempotency-Key"));
    const body = await request.json();
    const input = createWhatsAppOutboxSchema.parse(body);

    const permission =
      input.messageType === "UDHAAR_REMINDER" ||
      input.messageType === "PAYMENT_RECEIPT" ||
      input.messageType === "PASSBOOK_LINK"
        ? "customer:read_write"
        : "pos:sell";
    const auth = await requirePermission(permission, request);
    const baseUrl = resolveRequestBaseUrl(request);

    const { statusCode, data } = await createWhatsAppOutboxEntry({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      baseUrl,
      input,
    });

    return apiSuccess(data, { status: statusCode });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/whatsapp/outbox" });
  }
}
