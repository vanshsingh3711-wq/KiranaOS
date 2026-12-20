import { NextRequest } from "next/server";
import { loginSchema } from "@/modules/auth/schema";
import { loginWithPassword } from "@/modules/auth/service";
import { setSessionCookie } from "@/modules/auth/session";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const body = await request.json();
    const input = loginSchema.parse(body);
    const meta = getClientMeta(request);

    const result = await loginWithPassword(input, meta);
    const response = apiSuccess({
      user: result.user,
      tenant: result.tenant,
      store: result.store,
      entitlements: result.entitlements,
    });
    setSessionCookie(response, result.rawToken, result.expiresAt);
    return response;
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/auth/login" });
  }
}
