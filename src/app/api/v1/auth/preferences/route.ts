import { NextRequest } from "next/server";
import { updatePreferencesSchema } from "@/modules/auth/schema";
import { updateOwnPreferences } from "@/modules/auth/service";
import { requireAuth } from "@/modules/auth/session";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export async function PATCH(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    const body = await request.json();
    const input = updatePreferencesSchema.parse(body);

    const updated = await updateOwnPreferences(auth.userId, input);
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/auth/preferences" });
  }
}
