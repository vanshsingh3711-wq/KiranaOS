import { NextRequest } from "next/server";
import { requireAuth } from "@/modules/auth/session";
import {
  confirmVoiceCommandSchema,
  executeConfirmedVoiceCommand,
} from "@/modules/voice/executor";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { resolveRequestBaseUrl } from "@/shared/api/request-url";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("Idempotency-Key"));
    const body = await request.json();
    const input = confirmVoiceCommandSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await executeConfirmedVoiceCommand({
      auth,
      idempotencyKey,
      ipAddress,
      baseUrl: resolveRequestBaseUrl(request),
      input,
    });

    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/voice/confirm" });
  }
}
