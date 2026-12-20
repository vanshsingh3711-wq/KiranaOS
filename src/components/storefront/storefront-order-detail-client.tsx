"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  RefreshCw,
  Truck,
  XCircle,
} from "lucide-react";
import { dispatchStorefrontCartUpdate } from "@/components/storefront/storefront-cart-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import type { CustomerOrderDetailDto } from "@/modules/online-store/customer-orders.service";
import type { PublicStoreDto } from "@/modules/online-store/storefront.queries";
import type { OnlineOrderStatus } from "@prisma/client";

function newIdemKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const TRACK_STEPS_DELIVERY: Array<{ status: OnlineOrderStatus; label: string }> = [
  { status: "PENDING", label: "Placed" },
  { status: "ACCEPTED", label: "Accepted" },
  { status: "PREPARING", label: "Packing" },
  { status: "DISPATCHED", label: "Out for Delivery" },
  { status: "DELIVERED", label: "Delivered" },
];

const TRACK_STEPS_PICKUP: Array<{ status: OnlineOrderStatus; label: string }> = [
  { status: "PENDING", label: "Placed" },
  { status: "ACCEPTED", label: "Accepted" },
  { status: "PREPARING", label: "Packing" },
  { status: "READY_FOR_PICKUP", label: "Ready" },
  { status: "DELIVERED", label: "Picked Up" },
];

export function StorefrontOrderDetailClient({
  store,
  initialOrder,
}: {
  store: PublicStoreDto;
  initialOrder: CustomerOrderDetailDto;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [order, setOrder] = React.useState<CustomerOrderDetailDto>(initialOrder);
  const [busy, setBusy] = React.useState(false);

  const steps =
    order.fulfillmentType === "DELIVERY" ? TRACK_STEPS_DELIVERY : TRACK_STEPS_PICKUP;
  const activeStepIdx = steps.findIndex((s) => s.status === order.orderStatus);
  const isTerminalCancel = order.orderStatus === "CANCELLED" || order.orderStatus === "REJECTED";

  async function handleRespondAdjustment(approve: boolean) {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/public/store/${store.slug}/orders/${order.id}/approve-adjustment`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": newIdemKey(),
          },
          body: JSON.stringify({ approve }),
        },
      );
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not update order",
          description: json?.error?.message ?? "Please refresh and try again.",
          variant: "destructive",
        });
        return;
      }
      setOrder(json.data);
      toast({
        title: approve ? "Adjusted total approved" : "Order cancelled",
      });
    } catch {
      toast({ title: "Network error", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelOrder() {
    setBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/orders/${order.id}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": newIdemKey(),
        },
        body: JSON.stringify({ reason: "Cancelled by customer" }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Cannot cancel order",
          description: json?.error?.message ?? "Contact the store for help.",
          variant: "destructive",
        });
        return;
      }
      setOrder(json.data);
      toast({ title: "Order cancelled & reserved stock released" });
    } catch {
      toast({ title: "Network error", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function handleReorder() {
    setBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/orders/${order.id}/reorder`, {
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
      toast({ title: `Added ${json.data.addedCount} item(s) to cart` });
      router.push(`/store/${store.slug}/cart`);
    } catch {
      toast({ title: "Network error", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-3 py-5 pb-20 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link
            href={`/store/${store.slug}/orders`}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#172B4D] hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Orders
          </Link>
          <h1 className="text-lg font-bold text-[#172B4D] sm:text-xl">{order.orderNumber}</h1>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void handleReorder()}
          className="min-h-[38px] border-[#16B8A6]/40 text-[#0e7c70]"
        >
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          Reorder Items
        </Button>
      </div>

      {/* Customer Price Approval Prompt */}
      {order.requiresCustomerApproval && order.adjustedGrandTotal ? (
        <div className="mb-4 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 shadow-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="flex-1">
              <h2 className="text-sm font-bold text-amber-950">
                Action Required: Confirm Updated Bill Total
              </h2>
              <p className="mt-1 text-xs text-amber-900">
                After weighing loose items or substituting out-of-stock products, {store.name}{" "}
                updated the order total from <strong>₹{order.grandTotal}</strong> to{" "}
                <strong>₹{order.adjustedGrandTotal}</strong>.
              </p>
              {order.adjustmentNote ? (
                <p className="mt-1 text-xs font-medium text-amber-900">
                  Store note: &ldquo;{order.adjustmentNote}&rdquo;
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRespondAdjustment(true)}
                  className="min-h-[40px] bg-[#16B8A6] text-white hover:bg-[#139c8d]"
                >
                  <CheckCircle2 className="mr-1.5 h-4 w-4" />
                  Approve New Total (₹{order.adjustedGrandTotal})
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void handleRespondAdjustment(false)}
                  className="min-h-[40px] border-red-300 bg-white text-red-700 hover:bg-red-50"
                >
                  <XCircle className="mr-1.5 h-4 w-4" />
                  Decline &amp; Cancel Order
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Progress Tracker Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Clock className="h-3.5 w-3.5 text-[#16B8A6]" />
            <span>Placed on {new Date(order.createdAt).toLocaleString("en-IN")}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {order.linkedInvoiceNumber ? (
              <Badge variant="outline" className="border-[#16B8A6]/40 text-xs text-[#0e7c70]">
                Invoice {order.linkedInvoiceNumber}
              </Badge>
            ) : null}
            <Badge variant="secondary" className="text-xs font-bold">
              {order.paymentMethod} · {order.paymentStatus}
            </Badge>
          </div>
        </div>

        {isTerminalCancel ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>
              <strong>Order {order.orderStatus}</strong>
              {order.rejectionOrCancelReason ? (
                <div className="mt-0.5 text-xs">Reason: {order.rejectionOrCancelReason}</div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-5 gap-1.5 sm:gap-2">
            {steps.map((step, i) => {
              const reached = activeStepIdx >= i;
              return (
                <div key={step.status} className="text-center">
                  <div
                    className={`mx-auto mb-1 h-2 w-full rounded-full ${
                      reached ? "bg-[#16B8A6]" : "bg-slate-200"
                    }`}
                  />
                  <span
                    className={`block text-[10px] font-semibold sm:text-xs ${
                      reached ? "text-[#172B4D]" : "text-slate-400"
                    }`}
                  >
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-4 rounded-xl border border-slate-200 bg-[#F4F7FA] p-3 text-xs">
          {order.fulfillmentType === "DELIVERY" ? (
            <div className="flex items-start gap-2">
              <Truck className="mt-0.5 h-4 w-4 shrink-0 text-[#16B8A6]" />
              <div>
                <div className="font-bold text-[#172B4D]">
                  Home Delivery {order.deliveryPincode ? `· Pincode ${order.deliveryPincode}` : ""}
                </div>
                {order.deliveryAddress ? (
                  <div className="mt-0.5 text-slate-600">
                    {String(order.deliveryAddress.recipientName ?? "")} —{" "}
                    {String(order.deliveryAddress.line1 ?? "")},{" "}
                    {String(order.deliveryAddress.city ?? "")}
                  </div>
                ) : null}
                {order.assignedDeliveryNote ? (
                  <div className="mt-1 font-medium text-[#0e7c70]">
                    Delivery Update: {order.assignedDeliveryNote}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 font-semibold text-[#172B4D]">
              <MapPin className="h-4 w-4 text-[#16B8A6]" />
              <span>Store Pickup at {store.name}</span>
            </div>
          )}
        </div>

        {order.canCancel ? (
          <div className="mt-4 flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleCancelOrder()}
              className="min-h-[38px] border-red-200 text-red-700 hover:bg-red-50"
            >
              <XCircle className="mr-1.5 h-3.5 w-3.5" />
              Cancel Order
            </Button>
          </div>
        ) : null}
      </section>

      {/* Items & Totals */}
      <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-[#172B4D]">
          Items &amp; Bill Summary
        </h2>
        <div className="mt-3 divide-y divide-slate-100">
          {order.items.map((item) => (
            <div key={item.id} className="flex items-start justify-between gap-2 py-2.5 text-sm">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Package className="h-3.5 w-3.5 text-slate-400" />
                  <span className="font-semibold text-[#172B4D]">
                    {item.substituteProductName ?? item.productName}
                  </span>
                  {item.status === "OUT_OF_STOCK" ? (
                    <Badge variant="outline" className="border-red-200 text-[10px] text-red-700">
                      Out of Stock
                    </Badge>
                  ) : null}
                  {item.status === "SUBSTITUTED" ? (
                    <Badge variant="secondary" className="text-[10px]">
                      Replaced ({item.productName})
                    </Badge>
                  ) : null}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Ordered: {item.orderedUnitQty} {item.unitSymbol}
                  {item.actualUnitQty !== item.orderedUnitQty ? (
                    <span className="ml-2 font-semibold text-[#0e7c70]">
                      Packed: {item.actualUnitQty} {item.unitSymbol}
                    </span>
                  ) : null}
                  {" · "}₹{item.unitPrice}/{item.unitSymbol}
                </div>
              </div>
              <div className="font-bold text-[#172B4D]">₹{item.lineTotal}</div>
            </div>
          ))}
        </div>

        <dl className="mt-3 space-y-1.5 border-t border-slate-200 pt-3 text-sm">
          <div className="flex justify-between text-slate-600">
            <dt>Items Subtotal</dt>
            <dd className="font-semibold text-[#172B4D]">₹{order.subtotalGross}</dd>
          </div>
          <div className="flex justify-between text-slate-600">
            <dt>Delivery Fee</dt>
            <dd className="font-semibold text-[#172B4D]">₹{order.deliveryFee}</dd>
          </div>
          <div className="flex justify-between text-base font-bold text-[#172B4D]">
            <dt>Order Total</dt>
            <dd>₹{order.adjustedGrandTotal ?? order.grandTotal}</dd>
          </div>
        </dl>
      </section>

      {/* Events Timeline */}
      <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-[#172B4D]">
          Order Updates
        </h2>
        <div className="space-y-2 text-xs">
          {order.events.map((ev) => (
            <div
              key={ev.id}
              className="flex items-start justify-between gap-2 rounded-lg bg-[#F4F7FA] px-3 py-2"
            >
              <div>
                <span className="font-bold text-[#172B4D]">{ev.toStatus}</span>
                {ev.note ? <div className="text-slate-600">{ev.note}</div> : null}
              </div>
              <span className="shrink-0 text-[11px] text-slate-400">
                {new Date(ev.createdAt).toLocaleString("en-IN")}
              </span>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
