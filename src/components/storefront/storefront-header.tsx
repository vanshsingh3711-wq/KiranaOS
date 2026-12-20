"use client";

import * as React from "react";
import Link from "next/link";
import { Clock, MapPin, Package, Phone, Search, ShoppingBag, Store, Truck, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { StorefrontCartDto } from "@/modules/online-store/cart.service";
import type { PublicStoreDto } from "@/modules/online-store/storefront.queries";

export function StorefrontHeader({
  store,
  activePage = "home",
  initialCartCount = 0,
  customerSignedIn = false,
}: {
  store: PublicStoreDto;
  activePage?: "home" | "search" | "product" | "cart" | "account" | "checkout" | "orders";
  initialCartCount?: number;
  customerSignedIn?: boolean;
}) {
  const [cartCount, setCartCount] = React.useState(initialCartCount);

  React.useEffect(() => {
    function handleUpdate(event: Event) {
      const custom = event as CustomEvent<StorefrontCartDto>;
      if (custom.detail && custom.detail.storeSlug === store.slug) {
        setCartCount(custom.detail.itemCount);
      }
    }
    window.addEventListener("kirana:storefront-cart-updated", handleUpdate);
    return () => window.removeEventListener("kirana:storefront-cart-updated", handleUpdate);
  }, [store.slug]);

  const accentStyle = store.themeAccentColor
    ? ({ "--store-accent": store.themeAccentColor } as React.CSSProperties)
    : undefined;

  return (
    <div style={accentStyle}>
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#172B4D] text-white shadow-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6">
          <Link
            href={`/store/${store.slug}`}
            className="flex min-w-0 items-center gap-2.5 focus:outline-none"
          >
            {store.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={store.logoUrl}
                alt={store.name}
                className="h-9 w-9 shrink-0 rounded-lg border border-white/20 bg-white object-cover"
              />
            ) : (
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white"
                style={{ backgroundColor: store.themeAccentColor || "#16B8A6" }}
              >
                <Store className="h-4 w-4" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-sm font-bold leading-tight sm:text-base">
                {store.name}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-white/75">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    store.isOpenNow ? "bg-[#16B8A6]" : "bg-amber-400"
                  }`}
                />
                <span>{store.isOpenNow ? "Open Now" : "Closed Now"}</span>
                <span>·</span>
                <span>~{store.estimatedPrepMins} mins</span>
              </div>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {activePage !== "search" ? (
              <Link
                href={`/store/${store.slug}/search`}
                aria-label="Search store catalog"
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Search</span>
              </Link>
            ) : null}

            {customerSignedIn ? (
              <Link
                href={`/store/${store.slug}/orders`}
                aria-label="My online orders"
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                <Package className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Orders</span>
              </Link>
            ) : null}

            <Link
              href={`/store/${store.slug}/account`}
              aria-label="Customer account"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
            >
              <User className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{customerSignedIn ? "Account" : "Sign In"}</span>
            </Link>

            <Link
              href={`/store/${store.slug}/cart`}
              aria-label="Shopping cart"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#16B8A6] px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#139f8f]"
            >
              <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{cartCount > 0 ? cartCount : "Cart"}</span>
            </Link>
          </div>
        </div>
      </header>

      {activePage === "home" ? (
        <section className="border-b border-border bg-white">
          <div className="mx-auto max-w-6xl px-3 py-3 sm:px-6 sm:py-4">
            {store.bannerUrl ? (
              <div className="mb-3 overflow-hidden rounded-xl border border-border bg-[#F4F7FA]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={store.bannerUrl}
                  alt={`${store.name} banner`}
                  className="h-32 w-full object-cover sm:h-44"
                />
              </div>
            ) : null}

            {store.description ? (
              <p className="mb-2.5 text-xs text-muted-foreground sm:text-sm">{store.description}</p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {store.deliveryEnabled ? (
                <Badge variant="outline" className="gap-1 border-[#16B8A6]/40 bg-[#F4F7FA] text-[#172B4D]">
                  <Truck className="h-3 w-3 text-[#16B8A6]" aria-hidden="true" />
                  {Number(store.deliveryFee) > 0
                    ? `Delivery ₹${store.deliveryFee}${store.freeDeliveryAbove ? ` · Free above ₹${store.freeDeliveryAbove}` : ""}`
                    : "Free Home Delivery"}
                </Badge>
              ) : null}

              {store.pickupEnabled ? (
                <Badge variant="outline" className="gap-1 bg-[#F4F7FA] text-[#172B4D]">
                  <ShoppingBag className="h-3 w-3 text-[#172B4D]" aria-hidden="true" />
                  Store Pickup
                </Badge>
              ) : null}

              {Number(store.minOrderAmount) > 0 ? (
                <Badge variant="outline" className="bg-[#F4F7FA] text-[#172B4D]">
                  Min Order ₹{store.minOrderAmount}
                </Badge>
              ) : null}

              {store.openingHoursJson?.open && store.openingHoursJson?.close ? (
                <Badge variant="outline" className="gap-1 bg-[#F4F7FA] text-[#172B4D]">
                  <Clock className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                  {store.openingHoursJson.open} – {store.openingHoursJson.close}
                </Badge>
              ) : null}
            </div>

            {store.address || store.phone ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {store.address ? (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[#172B4D]" aria-hidden="true" />
                    <span className="break-words">{store.address}</span>
                  </span>
                ) : null}
                {store.phone ? (
                  <a
                    href={`tel:${store.phone}`}
                    className="inline-flex items-center gap-1 font-medium text-[#172B4D] hover:text-[#16B8A6]"
                  >
                    <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{store.phone}</span>
                  </a>
                ) : null}
              </div>
            ) : null}

            {!store.onlineOrderingEnabled ? (
              <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Catalog preview mode: online ordering is currently paused by the store owner.
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
