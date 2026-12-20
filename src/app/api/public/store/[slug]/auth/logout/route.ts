import { NextRequest } from "next/server";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  clearCustomerSessionCookie,
  logoutCustomerSession,
} from "@/modules/online-store/customer-auth.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const rawToken = request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    await logoutCustomerSession(rawToken);
    const response = apiSuccess({ loggedOut: true });
    clearCustomerSessionCookie(response);
    return response;
  } catch (err) {
    return handleApiError(err, { route: "POST /api/public/store/[slug]/auth/logout" });
  }
}
