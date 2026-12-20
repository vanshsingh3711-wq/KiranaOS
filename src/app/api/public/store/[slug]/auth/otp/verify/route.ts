import { NextRequest } from "next/server";
import {
  getGuestCartCookieName,
  setCustomerSessionCookie,
  verifyCustomerOtp,
  verifyOtpSchema,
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

    const body = await request.json();
    const input = verifyOtpSchema.parse(body);
    const meta = getClientMeta(request);
    const guestToken = request.cookies.get(getGuestCartCookieName(store.storeId))?.value;

    const result = await verifyCustomerOtp({
      slug,
      challengeId: input.challengeId,
      rawPhone: input.phone,
      otp: input.otp,
      fullName: input.fullName,
      guestToken,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const response = apiSuccess({ customerAccount: result.customerAccount });
    setCustomerSessionCookie(response, result.rawToken, result.expiresAt);
    return response;
  } catch (err) {
    return handleApiError(err, { route: "POST /api/public/store/[slug]/auth/otp/verify" });
  }
}
