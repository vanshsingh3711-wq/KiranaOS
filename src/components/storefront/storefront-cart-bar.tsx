"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, ShoppingBag } from "lucide-react";
import type { StorefrontCartDto } from "@/modules/online-store/cart.service";

export function dispatchStorefrontCartUpdate(cart: StorefrontCartDto) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<StorefrontCartDto>("kirana:storefront-cart-updated", {
        detail: cart,
      }),
    );
  }
}

export function StorefrontCartBar({
  storeSlug,
  initialCart,
}: {
  storeSlug: string;
  initialCart: StorefrontCartDto | null;
}) {
  const [cart, setCart] = React.useState<StorefrontCartDto | null>(initialCart);

  React.useEffect(() => {
    function handleUpdate(event: Event) {
      const custom = event as CustomEvent<StorefrontCartDto>;
      if (custom.detail && custom.detail.storeSlug === storeSlug) {
        setCart(custom.detail);
      }
    }
    window.addEventListener("kirana:storefront-cart-updated", handleUpdate);
    return () => window.removeEventListener("kirana:storefront-cart-updated", handleUpdate);
  }, [storeSlug]);

  if (!cart || cart.itemCount === 0) {
    return null;
  }

  return (
    <div className="fixed inset-x-0 bottom-3 z-40 px-3 sm:px-6">
      <div className="mx-auto max-w-2xl">
        <Link
          href={`/store/${storeSlug}/cart`}
          className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-white/15 bg-[#172B4D] px-4 py-2.5 text-white shadow-lg transition-transform hover:scale-[1.01]"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#16B8A6] text-white">
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white/80">
                {cart.itemCount} item{cart.itemCount === 1 ? "" : "s"} in cart
              </div>
              <div className="text-sm font-extrabold text-white">₹{cart.itemsSubtotal}</div>
            </div>
          </div>

          <span className="inline-flex items-center gap-1 rounded-lg bg-[#16B8A6] px-3 py-1.5 text-xs font-bold text-white">
            View Cart
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </Link>
      </div>
    </div>
  );
}
