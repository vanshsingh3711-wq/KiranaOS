import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/modules/auth/session";
import { interpretAndLogVoiceCommand } from "@/modules/voice/resolver";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const interpretSchema = z.object({
  transcript: z.string().trim().min(1, "Spoken or typed command cannot be empty").max(500),
  locale: z.enum(["hi-IN", "en-IN", "mr-IN", "hinglish"]).optional().default("hinglish"),
  recognitionConfidence: z.coerce.number().min(0).max(1).nullable().optional(),
});

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    const body = await request.json();
    const input = interpretSchema.parse(body);

    const resolution = await interpretAndLogVoiceCommand({
      auth,
      transcript: input.transcript,
      locale: input.locale,
      recognitionConfidence: input.recognitionConfidence ?? null,
    });

    return apiSuccess(resolution);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/voice/interpret" });
  }
}
