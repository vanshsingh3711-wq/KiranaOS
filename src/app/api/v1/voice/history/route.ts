import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/modules/auth/session";
import { cancelExecutedVoiceEntity, listVoiceHistory } from "@/modules/voice/executor";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

const undoSchema = z.object({
  voiceLogId: z.string().uuid(),
});

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const limit = Number(request.nextUrl.searchParams.get("limit") ?? "30");
    const history = await listVoiceHistory(auth.storeId, Number.isFinite(limit) ? limit : 30);
    return apiSuccess(history);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/voice/history" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("Idempotency-Key"));
    const body = await request.json();
    const { voiceLogId } = undoSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await cancelExecutedVoiceEntity({
      auth,
      voiceLogId,
      idempotencyKey,
      ipAddress,
    });

    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/voice/history" });
  }
}
