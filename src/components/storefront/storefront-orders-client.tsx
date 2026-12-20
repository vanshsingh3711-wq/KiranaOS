"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  KeyRound,
  Package,
  RefreshCw,
  ShoppingBag,
} from "lucide-react";
import { dispatchStorefrontCartUpdate } from "@/components/storefront/storefront-cart-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import type { CustomerOrderSummaryDto } from "@/modules/online-store/customer-orders.service";
import type { PublicStoreDto } from "@/modules/online-store/storefront.queries";
import type { OnlineOrderStatus } from "@prisma/client";

const CUSTOMER_STATUS_STYLE: Record<OnlineOrderStatus, { label: string; className: string }> = {
  PENDING: { label: "Order Placed", className: "bg-amber-100 text-amber-900 border-amber-300" },
  ACCEPTED: { label: "Accepted", className: "bg-sky-100 text-sky-900 border-sky-300" },
  PREPARING: { label: "Being Packed", className: "bg-indigo-100 text-indigo-900 border-indigo-300" },
  READY_FOR_PICKUP: {
    label: "Ready for Pickup",
    className: "bg-[#16B8A6]/15 text-[#0e7c70] border-[#16B8A6]/40",
  },
  DISPATCHED: { label: "Out for Delivery", className: "bg-blue-100 text-blue-900 border-blue-300" },
  DELIVERED: { label: "Delivered", className: "bg-emerald-100 text-emerald-900 border-emerald-300" },
  REJECTED: { label: "Rejected by Store", className: "bg-red-100 text-red-900 border-red-300" },
  CANCELLED: { label: "Cancelled", className: "bg-slate-200 text-slate-700 border-slate-300" },
};

export function StorefrontOrdersClient({
  store,
  customerSignedIn,
  initialOrders,
}: {
  store: PublicStoreDto;
  customerSignedIn: boolean;
  initialOrders: CustomerOrderSummaryDto[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [reorderingId, setReorderingId] = React.useState<string | null>(null);

  async function handleReorder(orderId: string) {
    setReorderingId(orderId);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/orders/${orderId}/reorder`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not reorder",
          description: json?.error?.message ?? "Please try again.",
          variant: "destructive",
        });
        return;
      }

      dispatchStorefrontCartUpdate(json.data.cart);
      const skipped = json.data.skippedItems as Array<{ productName: string; reason: string }>;
      toast({
        title: `Added ${json.data.addedCount} item(s) to cart`,
        description:
          skipped.length > 0
            ? `Skipped ${skipped.length} unavailable item(s).`
            : "Review quantities in your cart before checkout.",
      });
      router.push(`/store/${store.slug}/cart`);
    } catch {
      toast({ title: "Network error", variant: "destructive" });
    } finally {
      setReorderingId(null);
    }
  }

  if (!customerSignedIn) {
    return (
      <main className="mx-auto max-w-md px-3 py-8 sm:px-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xs">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#16B8A6]/15 text-[#16B8A6]">
            <KeyRound className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-[#172B4D]">Sign in to view your orders</h1>
          <p className="mt-1 text-sm text-slate-600">
            Verify your mobile number via OTP to track live orders and reorder from {store.name}.
          </p>
          <Button asChild className="mt-5 min-h-[44px] w-full bg-[#16B8A6] text-white hover:bg-[#139c8d]">
            <Link href={`/store/${store.slug}/account?next=/store/${store.slug}/orders`}>
              Sign In with Mobile OTP
            </Link>
          </Button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl px-3 py-5 pb-20 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-[#172B4D] sm:text-xl">My Orders</h1>
          <p className="text-xs text-slate-500">Order history &amp; live status at {store.name}</p>
        </div>
        <Button asChild variant="outline" size="sm" className="min-h-[38px]">
          <Link href={`/store/${store.slug}`}>Browse Products</Link>
        </Button>
      </div>

      {initialOrders.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <ShoppingBag className="mx-auto mb-3 h-10 w-10 text-slate-300" />
          <h2 className="text-base font-bold text-[#172B4D]">No orders placed yet</h2>
          <p className="mt-1 text-sm text-slate-600">
            Your orders from {store.name} will appear here for easy tracking and repeat ordering.
          </p>
          <Button asChild className="mt-4 min-h-[44px] bg-[#16B8A6] text-white hover:bg-[#139c8d]">
            <Link href={`/store/${store.slug}`}>Start Shopping</Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {initialOrders.map((order) => {
            const st = CUSTOMER_STATUS_STYLE[order.orderStatus];
            return (
              <div
                key={order.id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Package className="h-4 w-4 text-[#16B8A6]" />
                      <Link
                        href={`/store/${store.slug}/orders/${order.id}`}
                        className="text-sm font-bold text-[#172B4D] hover:underline"
                      >
                        {order.orderNumber}
                      </Link>
                      <Badge variant="outline" className={`text-[11px] ${st.className}`}>
                        {st.label}
                      </Badge>
                      {order.requiresCustomerApproval ? (
                        <Badge className="bg-amber-600 text-[10px] text-white hover:bg-amber-600">
                          <AlertTriangle className="mr-1 h-3 w-3" />
                          Approval Needed
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {new Date(order.createdAt).toLocaleString("en-IN")} ·{" "}
                      {order.fulfillmentType === "DELIVERY" ? "Home Delivery" : "Store Pickup"} ·{" "}
                      {order.itemCount} item(s)
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-base font-bold text-[#172B4D]">
                      ₹{order.adjustedGrandTotal ?? order.grandTotal}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {order.paymentMethod} · {order.paymentStatus}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <Button
                    asChild
                    size="sm"
                    variant={order.requiresCustomerApproval ? "default" : "outline"}
                    className={
                      order.requiresCustomerApproval
                        ? "min-h-[38px] bg-amber-600 text-white hover:bg-amber-700"
                        : "min-h-[38px]"
                    }
                  >
                    <Link href={`/store/${store.slug}/orders/${order.id}`}>
                      {order.requiresCustomerApproval ? "Review & Approve Total" : "Track Order"}
                      <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                    </Link>
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={reorderingId === order.id}
                    onClick={() => void handleReorder(order.id)}
                    className="min-h-[38px] border-[#16B8A6]/40 text-[#0e7c70] hover:bg-[#16B8A6]/10"
                  >
                    <RefreshCw
                      className={`mr-1.5 h-3.5 w-3.5 ${reorderingId === order.id ? "animate-spin" : ""}`}
                    />
                    {reorderingId === order.id ? "Adding..." : "Reorder"}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
