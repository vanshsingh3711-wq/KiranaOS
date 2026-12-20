import { NextRequest } from "next/server";
import { clearStorefrontCart, getStorefrontCart } from "@/modules/online-store/cart.service";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getCustomerContextFromToken,
  getGuestCartCookieName,
} from "@/modules/online-store/customer-auth.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const store = await resolvePublicStoreBySlug(slug);
    if (!store) {
      throw notFoundError("Online storefront not found or unavailable");
    }

    const custToken = request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const customer = await getCustomerContextFromToken(custToken);
    const guestToken = request.cookies.get(getGuestCartCookieName(store.storeId))?.value;

    const cart = await getStorefrontCart({
      slug,
      customerAccountId: customer?.customerAccountId ?? null,
      guestToken: guestToken ?? null,
    });
    return apiSuccess(cart);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/cart" });
  }
}

export async function DELETE(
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

    const custToken = request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const customer = await getCustomerContextFromToken(custToken);
    const guestToken = request.cookies.get(getGuestCartCookieName(store.storeId))?.value;

    const cart = await clearStorefrontCart({
      slug,
      customerAccountId: customer?.customerAccountId ?? null,
      guestToken: guestToken ?? null,
    });
    return apiSuccess(cart);
  } catch (err) {
    return handleApiError(err, { route: "DELETE /api/public/store/[slug]/cart" });
  }
}
