import { cookies } from "next/headers";
import { getStorefrontCart, type StorefrontCartDto } from "@/modules/online-store/cart.service";
import {
  getGuestCartCookieName,
  getServerCustomerContext,
  type CustomerAuthContext,
} from "@/modules/online-store/customer-auth.service";

/**
 * Resolves the active customer session (if signed in) and the live server-calculated
 * storefront cart (authenticated or guest-cookie-backed) for SSR storefront pages.
 */
export async function getStorefrontSsrContext(params: {
  storeId: string;
  slug: string;
}): Promise<{
  customer: CustomerAuthContext | null;
  cart: StorefrontCartDto | null;
}> {
  const [customer, cookieStore] = await Promise.all([getServerCustomerContext(), cookies()]);
  const guestToken = cookieStore.get(getGuestCartCookieName(params.storeId))?.value;

  const cart =
    customer || guestToken
      ? await getStorefrontCart({
          slug: params.slug,
          customerAccountId: customer?.customerAccountId,
          guestToken,
        }).catch(() => null)
      : null;

  return { customer, cart };
}
