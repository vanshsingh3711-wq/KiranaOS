import { NextRequest } from "next/server";
import { putCartItemSchema, putStorefrontCartItem } from "@/modules/online-store/cart.service";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getCustomerContextFromToken,
  getGuestCartCookieName,
  setGuestCartCookie,
} from "@/modules/online-store/customer-auth.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export async function PUT(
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
    const input = putCartItemSchema.parse(body);

    const custToken = request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const customer = await getCustomerContextFromToken(custToken);
    const guestToken = request.cookies.get(getGuestCartCookieName(store.storeId))?.value;

    const { cart, activeGuestToken } = await putStorefrontCartItem({
      slug,
      customerAccountId: customer?.customerAccountId ?? null,
      guestToken: guestToken ?? null,
      input,
    });

    const response = apiSuccess(cart);
    if (activeGuestToken && activeGuestToken !== guestToken) {
      setGuestCartCookie(response, store.storeId, activeGuestToken);
    }
    return response;
  } catch (err) {
    return handleApiError(err, { route: "PUT /api/public/store/[slug]/cart/items" });
  }
}
