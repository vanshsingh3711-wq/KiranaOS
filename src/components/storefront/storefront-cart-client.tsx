"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Minus,
  Package,
  Plus,
  Scale,
  ShoppingBag,
  Trash2,
  Truck,
  UserCheck,
} from "lucide-react";
import { RecommendationCarousel } from "@/components/storefront/recommendation-carousel";
import { dispatchStorefrontCartUpdate } from "@/components/storefront/storefront-cart-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { trackCartMutationEvent } from "@/lib/recommendation-tracker";
import type {
  StorefrontCartDto,
  StorefrontCartLineDto,
} from "@/modules/online-store/cart.service";
import type { PublicStoreDto } from "@/modules/online-store/storefront.queries";

function formatStepQty(line: StorefrontCartLineDto, delta: number): string {
  const current = Number(line.unitQty);
  const next = Math.max(0, current + delta);
  if (next <= 0) return "0";
  if (line.isLoose) {
    return next.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  }
  return String(Math.round(next));
}

export function StorefrontCartClient({
  store,
  initialCart,
  customerSignedIn,
  customerPhone,
}: {
  store: PublicStoreDto;
  initialCart: StorefrontCartDto;
  customerSignedIn: boolean;
  customerPhone?: string | null;
}) {
  const { toast } = useToast();
  const [cart, setCart] = React.useState<StorefrontCartDto>(initialCart);
  const [busyLineId, setBusyLineId] = React.useState<string | null>(null);
  const [clearing, setClearing] = React.useState(false);

  async function updateLineQuantity(line: StorefrontCartLineDto, targetQty: string) {
    setBusyLineId(line.itemId);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/cart/items`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: line.productId,
          unitId: line.unitId,
          unitQty: targetQty,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not update cart",
          description: json?.error?.message ?? "Please check available stock.",
          variant: "destructive",
        });
        return;
      }
      setCart(json.data);
      dispatchStorefrontCartUpdate(json.data);
      const prevQty = Number(line.unitQty);
      const nextQtyNum = Number(targetQty);
      if (nextQtyNum > prevQty) {
        trackCartMutationEvent(store.slug, {
          eventType: "ADDED_TO_CART",
          productId: line.productId,
          quantity: nextQtyNum - prevQty,
          unitPrice: Number(line.unitPrice) || 0,
        });
      } else if (nextQtyNum < prevQty) {
        trackCartMutationEvent(store.slug, {
          eventType: "REMOVED_FROM_CART",
          productId: line.productId,
          quantity: prevQty - nextQtyNum,
          unitPrice: Number(line.unitPrice) || 0,
        });
      }
    } catch {
      toast({
        title: "Network error",
        description: "Unable to update item quantity right now.",
        variant: "destructive",
      });
    } finally {
      setBusyLineId(null);
    }
  }

  async function handleClearCart() {
    setClearing(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/cart`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not clear cart",
          description: json?.error?.message ?? "Please try again.",
          variant: "destructive",
        });
        return;
      }
      setCart(json.data);
      dispatchStorefrontCartUpdate(json.data);
      toast({ title: "Cart cleared" });
    } catch {
      toast({
        title: "Network error",
        description: "Unable to clear cart right now.",
        variant: "destructive",
      });
    } finally {
      setClearing(false);
    }
  }

  const minOrderNum = Number(cart.minOrderAmount);
  const subtotalNum = Number(cart.itemsSubtotal);
  const minOrderProgressPct =
    minOrderNum > 0 ? Math.min(100, Math.round((subtotalNum / minOrderNum) * 100)) : 100;

  return (
    <main className="mx-auto max-w-5xl px-3 py-5 pb-14 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link
            href={`/store/${store.slug}`}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#172B4D] hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Continue Shopping
          </Link>
          <h1 className="text-lg font-bold text-[#172B4D] sm:text-xl">
            Your Cart ({cart.itemCount})
          </h1>
        </div>

        {cart.items.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={clearing}
            onClick={handleClearCart}
            className="min-h-[38px] border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {clearing ? "Clearing..." : "Clear Cart"}
          </Button>
        ) : null}
      </div>

      {!store.onlineOrderingEnabled ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <div>
            Online ordering is currently paused by {store.name}. You can review your saved items
            and check back shortly.
          </div>
        </div>
      ) : null}

      {cart.hasAvailabilityIssues ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <div>
            One or more items in your cart exceed current available stock or maximum order
            quantities. Please adjust quantities below before proceeding.
          </div>
        </div>
      ) : null}

      {cart.items.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#16B8A6]/10 text-[#16B8A6]">
            <ShoppingBag className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="text-base font-bold text-[#172B4D]">Your cart is empty</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Browse groceries, loose staples, dairy, and household essentials from {store.name}.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            <Button asChild className="min-h-[44px] bg-[#16B8A6] text-white hover:bg-[#139c8d]">
              <Link href={`/store/${store.slug}`}>Browse Catalogue</Link>
            </Button>
            {!customerSignedIn ? (
              <Button asChild variant="outline" className="min-h-[44px]">
                <Link href={`/store/${store.slug}/account?next=/store/${store.slug}/cart`}>
                  Sign In with Mobile OTP
                </Link>
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          {/* Cart Lines */}
          <div className="space-y-3">
            {minOrderNum > 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#172B4D]">
                  <span>
                    {cart.meetsMinOrder
                      ? `Minimum order of ₹${cart.minOrderAmount} reached`
                      : `Add ₹${cart.minOrderRemaining} more to reach minimum order (₹${cart.minOrderAmount})`}
                  </span>
                  <span className="text-[#16B8A6]">{minOrderProgressPct}%</span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all ${
                      cart.meetsMinOrder ? "bg-[#16B8A6]" : "bg-[#172B4D]"
                    }`}
                    style={{ width: `${minOrderProgressPct}%` }}
                  />
                </div>
              </div>
            ) : null}

            {cart.items.map((line) => {
              const isBusy = busyLineId === line.itemId;
              const step = line.isLoose ? 0.25 : 1;
              const decQty = formatStepQty(line, -step);
              const incQty = formatStepQty(line, step);
              const hasSavings = Number(line.lineSavings) > 0;

              return (
                <div
                  key={line.itemId}
                  className={`rounded-xl border bg-white p-3.5 shadow-xs ${
                    !line.isAvailable || line.warning ? "border-red-300" : "border-slate-200"
                  }`}
                >
                  <div className="flex gap-3">
                    <Link
                      href={`/store/${store.slug}/products/${line.productId}`}
                      className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                    >
                      {line.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={line.imageUrl}
                          alt={line.productName}
                          className="h-full w-full object-cover"
                        />
                      ) : line.isLoose ? (
                        <Scale className="h-6 w-6 text-[#16B8A6]" aria-hidden="true" />
                      ) : (
                        <Package className="h-6 w-6 text-slate-400" aria-hidden="true" />
                      )}
                    </Link>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={`/store/${store.slug}/products/${line.productId}`}
                            className="line-clamp-2 text-sm font-bold text-[#172B4D] hover:underline"
                          >
                            {line.productName}
                          </Link>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                            <span>
                              ₹{line.unitPrice} / {line.unitSymbol}
                            </span>
                            {line.isLoose ? (
                              <Badge
                                variant="secondary"
                                className="bg-[#16B8A6]/10 px-1.5 py-0 text-[11px] font-semibold text-[#0e7c70]"
                              >
                                Loose · {line.unitQty} {line.unitSymbol}
                              </Badge>
                            ) : null}
                            {hasSavings ? (
                              <span className="font-medium text-emerald-700">
                                Saved ₹{line.lineSavings}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <div className="text-sm font-bold text-[#172B4D]">₹{line.lineTotal}</div>
                          {hasSavings ? (
                            <div className="text-xs text-slate-400 line-through">
                              ₹{(Number(line.lineTotal) + Number(line.lineSavings)).toFixed(2)}
                            </div>
                          ) : null}
                        </div>
                      </div>

                      {line.warning ? (
                        <div className="mt-2 flex items-center gap-1.5 rounded-md bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{line.warning}</span>
                        </div>
                      ) : null}

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label={`Decrease quantity for ${line.productName}`}
                            onClick={() => void updateLineQuantity(line, decQty)}
                            className="flex h-9 w-9 items-center justify-center text-[#172B4D] hover:bg-slate-200/70 disabled:opacity-50"
                          >
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <span className="min-w-[60px] px-2 text-center text-xs font-bold text-[#172B4D]">
                            {line.unitQty} {line.unitSymbol}
                          </span>
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label={`Increase quantity for ${line.productName}`}
                            onClick={() => void updateLineQuantity(line, incQty)}
                            className="flex h-9 w-9 items-center justify-center bg-[#16B8A6] text-white hover:bg-[#139c8d] disabled:opacity-50"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void updateLineQuantity(line, "0")}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-red-700 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bill Summary Card */}
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <h2 className="text-base font-bold text-[#172B4D]">Price Breakdown</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Prices & stock are live-calculated by {store.name}
              </p>

              <dl className="mt-4 space-y-2.5 text-sm">
                <div className="flex items-center justify-between text-slate-700">
                  <dt>Items Subtotal ({cart.itemCount})</dt>
                  <dd className="font-semibold text-[#172B4D]">₹{cart.itemsSubtotal}</dd>
                </div>

                {Number(cart.totalMrpSavings) > 0 ? (
                  <div className="flex items-center justify-between text-emerald-700">
                    <dt>MRP Savings</dt>
                    <dd className="font-semibold">- ₹{cart.totalMrpSavings}</dd>
                  </div>
                ) : null}

                {Number(cart.taxAmount) > 0 ? (
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <dt>Includes / GST (Taxable ₹{cart.taxableAmount})</dt>
                    <dd>₹{cart.taxAmount}</dd>
                  </div>
                ) : null}

                <div className="flex items-center justify-between text-slate-700">
                  <dt className="flex items-center gap-1.5">
                    <Truck className="h-3.5 w-3.5 text-[#16B8A6]" aria-hidden="true" />
                    <span>Estimated Delivery Fee</span>
                  </dt>
                  <dd className="font-semibold text-[#172B4D]">
                    {Number(cart.estimatedDeliveryFee) === 0 ? (
                      <span className="text-emerald-700">Free</span>
                    ) : (
                      `₹${cart.estimatedDeliveryFee}`
                    )}
                  </dd>
                </div>

                {cart.freeDeliveryAbove ? (
                  <p className="text-xs text-slate-500">
                    Free home delivery on orders ₹{cart.freeDeliveryAbove} & above
                    {cart.pickupEnabled ? " · Free store pickup always available" : ""}.
                  </p>
                ) : null}

                <div className="border-t border-slate-200 pt-3">
                  <div className="flex items-center justify-between text-base font-bold text-[#172B4D]">
                    <dt>Estimated Total</dt>
                    <dd>₹{cart.estimatedTotalWithDelivery}</dd>
                  </div>
                </div>
              </dl>

              <div className="mt-5 rounded-xl border border-slate-200 bg-[#F4F7FA] p-3.5">
                {!customerSignedIn ? (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-[#172B4D]">
                      Sign in with your mobile number to continue to delivery / pickup checkout.
                    </p>
                    <Button
                      asChild
                      className="min-h-[44px] w-full bg-[#16B8A6] font-semibold text-white hover:bg-[#139c8d]"
                    >
                      <Link
                        href={`/store/${store.slug}/account?next=/store/${store.slug}/checkout`}
                      >
                        Sign In &amp; Proceed to Checkout
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#172B4D]">
                      <UserCheck className="h-4 w-4 text-[#16B8A6]" aria-hidden="true" />
                      <span>Signed in{customerPhone ? ` (+${customerPhone})` : ""}</span>
                    </div>

                    {!cart.onlineOrderingEnabled ||
                    !cart.meetsMinOrder ||
                    cart.hasAvailabilityIssues ? (
                      <>
                        <Button
                          type="button"
                          disabled
                          className="min-h-[44px] w-full bg-slate-300 font-semibold text-slate-600"
                        >
                          Proceed to Checkout
                        </Button>
                        <p className="text-xs text-amber-800">
                          {!cart.onlineOrderingEnabled
                            ? "Online ordering is currently paused by this store."
                            : cart.hasAvailabilityIssues
                              ? "Fix the stock or quantity warnings above to continue."
                              : `Add ₹${cart.minOrderRemaining} more to reach the ₹${cart.minOrderAmount} minimum order.`}
                        </p>
                      </>
                    ) : (
                      <Button
                        asChild
                        className="min-h-[44px] w-full bg-[#16B8A6] font-semibold text-white hover:bg-[#139c8d]"
                      >
                        <Link href={`/store/${store.slug}/checkout`}>
                          Proceed to Checkout · ₹{cart.estimatedTotalWithDelivery}
                        </Link>
                      </Button>
                    )}

                    <Button asChild variant="outline" size="sm" className="min-h-[38px] w-full">
                      <Link href={`/store/${store.slug}/account`}>Manage Saved Addresses</Link>
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
          </div>

          <div className="min-w-0 pt-2">
            <RecommendationCarousel
              storeSlug={store.slug}
              type="COMPLETE_YOUR_BASKET"
              titleOverride="Complete Your Basket"
              subtitle="Handy essentials that pair well with what is in your cart"
              excludeCart
              limit={8}
              refreshKey={cart.items.map((i) => i.productId).sort().join(",")}
              onlineOrderingEnabled={store.onlineOrderingEnabled}
              onCartChange={setCart}
            />
          </div>
        </div>
      )}
    </main>
  );
}
