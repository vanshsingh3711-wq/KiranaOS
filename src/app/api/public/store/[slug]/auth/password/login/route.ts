import { NextRequest } from "next/server";
import {
  getGuestCartCookieName,
  loginCustomerPasswordSchema,
  loginCustomerWithPassword,
  setCustomerSessionCookie,
} from "@/modules/online-store/customer-auth.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    assertSameOrigin(request);
    const { slug } = await context.params;
    const store = await resolvePublicStoreBySlug(slug);
    if (!store) {
      throw notFoundError("Online storefront not found or unavailable");
    }

    const input = loginCustomerPasswordSchema.parse(await request.json());
    const meta = getClientMeta(request);
    const guestToken = request.cookies.get(getGuestCartCookieName(store.storeId))?.value;

    const result = await loginCustomerWithPassword({
      slug,
      rawPhone: input.phone,
      password: input.password,
      guestToken,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const response = apiSuccess({ customerAccount: result.customerAccount });
    setCustomerSessionCookie(response, result.rawToken, result.expiresAt);
    return response;
  } catch (err) {
    return handleApiError(err, {
      route: "POST /api/public/store/[slug]/auth/password/login",
    });
  }
}
