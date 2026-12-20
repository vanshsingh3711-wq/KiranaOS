import { NextRequest } from "next/server";
import { logoutSession } from "@/modules/auth/service";
import { clearSessionCookie, requireAuth, SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const ctx = await requireAuth(request);
    const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    await logoutSession(rawToken);

    const response = apiSuccess({ loggedOut: true, userId: ctx.userId });
    clearSessionCookie(response);
    return response;
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/auth/logout" });
  }
}
