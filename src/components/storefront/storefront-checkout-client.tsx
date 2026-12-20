"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  CheckCircle2,
  Clock,
  KeyRound,
  MapPin,
  Plus,
  ShoppingBag,
  Store,
  Truck,
} from "lucide-react";
import { dispatchStorefrontCartUpdate } from "@/components/storefront/storefront-cart-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import type { StorefrontCartDto } from "@/modules/online-store/cart.service";
import type { OnlineOrderDto } from "@/modules/online-store/checkout.service";
import type { CustomerAddressDto } from "@/modules/online-store/customer-auth.service";
import type { PublicStoreDto } from "@/modules/online-store/storefront.queries";

function generateAttemptIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function StorefrontCheckoutClient({
  store,
  initialCart,
  customerSignedIn,
  customerPhone,
  customerName,
  initialAddresses,
}: {
  store: PublicStoreDto;
  initialCart: StorefrontCartDto;
  customerSignedIn: boolean;
  customerPhone?: string | null;
  customerName?: string | null;
  initialAddresses: CustomerAddressDto[];
}) {
  const { toast } = useToast();

  const defaultFulfillment: "DELIVERY" | "PICKUP" = store.deliveryEnabled ? "DELIVERY" : "PICKUP";
  const [fulfillmentType, setFulfillmentType] = React.useState<"DELIVERY" | "PICKUP">(
    defaultFulfillment,
  );
  const [paymentMethod, setPaymentMethod] = React.useState<"COD" | "PAY_AT_STORE">(
    defaultFulfillment === "PICKUP" ? "PAY_AT_STORE" : "COD",
  );
  const [addresses, setAddresses] = React.useState<CustomerAddressDto[]>(initialAddresses);
  const [selectedAddressId, setSelectedAddressId] = React.useState<string>(() => {
    const serviceableDefault =
      initialAddresses.find((a) => a.isDefault && a.isServiceable !== false) ??
      initialAddresses.find((a) => a.isServiceable !== false) ??
      initialAddresses[0];
    return serviceableDefault?.id ?? "";
  });
  const [notes, setNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [placedOrder, setPlacedOrder] = React.useState<OnlineOrderDto | null>(null);
  const [idempotencyKey, setIdempotencyKey] = React.useState<string>(() =>
    generateAttemptIdempotencyKey(),
  );

  // Quick Add Address Form inside checkout
  const [showAddAddress, setShowAddAddress] = React.useState(false);
  const [addrBusy, setAddrBusy] = React.useState(false);
  const [addrForm, setAddrForm] = React.useState({
    label: "Home",
    recipientName: customerName ?? "",
    phone: customerPhone ? customerPhone.slice(-10) : "",
    line1: "",
    line2: "",
    landmark: "",
    city: "",
    pincode: store.serviceablePincodes[0] ?? "",
  });

  function selectFulfillment(next: "DELIVERY" | "PICKUP") {
    setFulfillmentType(next);
    if (next === "DELIVERY" && paymentMethod === "PAY_AT_STORE") {
      setPaymentMethod("COD");
    } else if (next === "PICKUP" && paymentMethod === "COD") {
      setPaymentMethod("PAY_AT_STORE");
    }
    setIdempotencyKey(generateAttemptIdempotencyKey());
  }

  const selectedAddress = addresses.find((a) => a.id === selectedAddressId) ?? null;
  const deliveryFee =
    fulfillmentType === "PICKUP" ? "0.00" : initialCart.estimatedDeliveryFee;
  const payableTotal = (
    Number(initialCart.itemsSubtotal) + Number(deliveryFee)
  ).toFixed(2);

  async function handleAddAddress(e: React.FormEvent) {
    e.preventDefault();
    setAddrBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/addresses`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: addrForm.label.trim() || "Home",
          recipientName: addrForm.recipientName.trim(),
          phone: addrForm.phone.trim(),
          line1: addrForm.line1.trim(),
          line2: addrForm.line2.trim() || undefined,
          landmark: addrForm.landmark.trim() || undefined,
          city: addrForm.city.trim(),
          pincode: addrForm.pincode.trim(),
          isDefault: addresses.length === 0,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not save address",
          description: json?.error?.message ?? "Please verify all fields & 6-digit pincode.",
          variant: "destructive",
        });
        return;
      }
      const created: CustomerAddressDto = json.data;
      setAddresses((prev) => [created, ...prev]);
      setSelectedAddressId(created.id);
      setShowAddAddress(false);
      setIdempotencyKey(generateAttemptIdempotencyKey());
      toast({ title: "Delivery address added" });
    } catch {
      toast({ title: "Network error", variant: "destructive" });
    } finally {
      setAddrBusy(false);
    }
  }

  async function handlePlaceOrder(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          fulfillmentType,
          ...(fulfillmentType === "DELIVERY" ? { addressId: selectedAddressId } : {}),
          paymentMethod,
          notes: notes.trim() || undefined,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Unable to place order",
          description: json?.error?.message ?? "Please check cart stock and delivery details.",
          variant: "destructive",
        });
        return;
      }

      const createdOrder: OnlineOrderDto = json.data;
      setPlacedOrder(createdOrder);
      dispatchStorefrontCartUpdate({
        ...initialCart,
        cartId: null,
        itemCount: 0,
        items: [],
        itemsSubtotal: "0.00",
        totalMrpSavings: "0.00",
        taxableAmount: "0.00",
        taxAmount: "0.00",
        estimatedDeliveryFee: "0.00",
        estimatedTotalWithDelivery: "0.00",
      });
      toast({
        title: "Order placed!",
        description: `Order #${createdOrder.orderNumber} sent to ${store.name}.`,
      });
    } catch {
      toast({
        title: "Network error",
        description: "Please tap Place Order again safely (duplicate protection is active).",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (!customerSignedIn) {
    return (
      <main className="mx-auto max-w-md px-3 py-8 sm:px-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xs">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#16B8A6]/15 text-[#16B8A6]">
            <KeyRound className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-lg font-bold text-[#172B4D]">Sign in to Checkout</h1>
          <p className="mt-1 text-sm text-slate-600">
            Verify your mobile number via OTP to place an order with {store.name}. Your cart items
            will stay saved.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <Button asChild className="min-h-[44px] bg-[#16B8A6] text-white hover:bg-[#139c8d]">
              <Link href={`/store/${store.slug}/account?next=/store/${store.slug}/checkout`}>
                Sign In with Mobile OTP
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-[44px]">
              <Link href={`/store/${store.slug}/cart`}>Back to Cart</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (placedOrder) {
    return (
      <main className="mx-auto max-w-2xl px-3 py-6 pb-16 sm:px-6">
        <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs sm:p-7">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">
                Order Received · {placedOrder.orderStatus}
              </Badge>
              <h1 className="mt-1.5 text-xl font-bold text-[#172B4D]">
                Order #{placedOrder.orderNumber}
              </h1>
              <p className="mt-0.5 text-sm text-slate-600">
                Your stock has been reserved at {store.name} while the shop confirms your order.
              </p>
            </div>
          </div>

          <div className="mt-5 grid gap-3 rounded-xl border border-slate-200 bg-[#F4F7FA] p-4 text-xs sm:grid-cols-2">
            <div>
              <span className="font-semibold text-slate-500">Fulfillment Mode</span>
              <div className="mt-0.5 font-bold text-[#172B4D]">
                {placedOrder.fulfillmentType === "DELIVERY" ? "Home Delivery" : "Store Pickup"}
              </div>
              {placedOrder.deliveryPincode ? (
                <div className="text-slate-600">Pincode: {placedOrder.deliveryPincode}</div>
              ) : null}
            </div>
            <div>
              <span className="font-semibold text-slate-500">Payment</span>
              <div className="mt-0.5 font-bold text-[#172B4D]">
                {placedOrder.paymentMethod === "COD" ? "Cash on Delivery" : "Pay at Store"} ·{" "}
                {placedOrder.paymentStatus}
              </div>
              {placedOrder.reservationExpiresAt ? (
                <div className="text-slate-600">
                  Hold active until{" "}
                  {new Date(placedOrder.reservationExpiresAt).toLocaleTimeString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-4">
            {placedOrder.items.map((item) => (
              <div key={item.id} className="flex items-center justify-between py-2.5 text-sm">
                <div>
                  <div className="font-semibold text-[#172B4D]">{item.productName}</div>
                  <div className="text-xs text-slate-500">
                    {item.orderedUnitQty} {item.unitSymbol} × ₹{item.unitPrice}
                  </div>
                </div>
                <div className="font-bold text-[#172B4D]">₹{item.lineTotal}</div>
              </div>
            ))}
            <div className="flex items-center justify-between py-3 text-base font-bold text-[#172B4D]">
              <span>Grand Total</span>
              <span>₹{placedOrder.grandTotal}</span>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2.5">
            <Button asChild className="min-h-[44px] bg-[#16B8A6] text-white hover:bg-[#139c8d]">
              <Link href={`/store/${store.slug}/orders/${placedOrder.id}`}>
                Track Order Status
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-[44px]">
              <Link href={`/store/${store.slug}`}>Continue Shopping</Link>
            </Button>
            <Button asChild variant="outline" className="min-h-[44px]">
              <Link href={`/store/${store.slug}/account`}>Profile &amp; Addresses</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (initialCart.items.length === 0) {
    return (
      <main className="mx-auto max-w-md px-3 py-8 sm:px-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xs">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <ShoppingBag className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-lg font-bold text-[#172B4D]">Your cart is empty</h1>
          <p className="mt-1 text-sm text-slate-600">
            Add groceries from {store.name} before checking out.
          </p>
          <Button asChild className="mt-4 min-h-[44px] bg-[#16B8A6] text-white hover:bg-[#139c8d]">
            <Link href={`/store/${store.slug}`}>Browse Products</Link>
          </Button>
        </div>
      </main>
    );
  }

  const blockedReason = !store.onlineOrderingEnabled
    ? "Online ordering is currently paused by this store."
    : !initialCart.meetsMinOrder
      ? `Add ₹${initialCart.minOrderRemaining} more to reach minimum order (₹${initialCart.minOrderAmount}).`
      : initialCart.hasAvailabilityIssues
        ? "One or more cart items exceed available stock or max order limit."
        : fulfillmentType === "DELIVERY" && !store.deliveryEnabled
          ? "Home delivery is not available right now."
          : fulfillmentType === "PICKUP" && !store.pickupEnabled
            ? "Store pickup is not available right now."
            : fulfillmentType === "DELIVERY" && !selectedAddress
              ? "Select or add a delivery address."
              : fulfillmentType === "DELIVERY" && selectedAddress?.isServiceable === false
                ? `Delivery is unavailable for pincode ${selectedAddress.pincode}. Choose another address or switch to Store Pickup.`
                : null;

  return (
    <main className="mx-auto max-w-5xl px-3 py-5 pb-16 sm:px-6">
      <div className="mb-4 flex items-center gap-2">
        <Link
          href={`/store/${store.slug}/cart`}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#172B4D] hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Cart
        </Link>
        <h1 className="text-lg font-bold text-[#172B4D] sm:text-xl">Checkout</h1>
      </div>

      {blockedReason ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <span>{blockedReason}</span>
        </div>
      ) : null}

      <form onSubmit={handlePlaceOrder} className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          {/* Step 1: Fulfillment Mode */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[#172B4D]">
              1. Delivery or Store Pickup
            </h2>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {store.deliveryEnabled ? (
                <button
                  type="button"
                  onClick={() => selectFulfillment("DELIVERY")}
                  className={`flex min-h-[68px] items-start gap-3 rounded-xl border p-3.5 text-left transition ${
                    fulfillmentType === "DELIVERY"
                      ? "border-[#16B8A6] bg-[#16B8A6]/5"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Truck className="mt-0.5 h-5 w-5 shrink-0 text-[#16B8A6]" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-bold text-[#172B4D]">Home Delivery</div>
                    <div className="text-xs text-slate-600">
                      {Number(initialCart.estimatedDeliveryFee) === 0
                        ? "Free delivery applied"
                        : `Delivery fee ₹${initialCart.estimatedDeliveryFee}`}
                    </div>
                  </div>
                </button>
              ) : null}

              {store.pickupEnabled ? (
                <button
                  type="button"
                  onClick={() => selectFulfillment("PICKUP")}
                  className={`flex min-h-[68px] items-start gap-3 rounded-xl border p-3.5 text-left transition ${
                    fulfillmentType === "PICKUP"
                      ? "border-[#16B8A6] bg-[#16B8A6]/5"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Store className="mt-0.5 h-5 w-5 shrink-0 text-[#16B8A6]" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-bold text-[#172B4D]">Store Pickup (Free)</div>
                    <div className="flex items-center gap-1 text-xs text-slate-600">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      <span>Ready in ~{store.estimatedPrepMins} mins</span>
                    </div>
                  </div>
                </button>
              ) : null}
            </div>
          </section>

          {/* Step 2: Delivery Address or Pickup Info */}
          {fulfillmentType === "DELIVERY" ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wide text-[#172B4D]">
                    2. Select Delivery Address
                  </h2>
                  {store.serviceablePincodes.length > 0 ? (
                    <p className="text-xs text-slate-500">
                      Serviceable pincodes: {store.serviceablePincodes.join(", ")}
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setShowAddAddress((v) => !v)}
                  className="min-h-[36px]"
                >
                  <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  {showAddAddress ? "Close Form" : "Add New Address"}
                </Button>
              </div>

              {showAddAddress ? (
                <div className="mt-3 space-y-2.5 rounded-xl border border-slate-200 bg-[#F4F7FA] p-3.5">
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <Input
                      placeholder="Label (Home)"
                      value={addrForm.label}
                      onChange={(e) => setAddrForm((p) => ({ ...p, label: e.target.value }))}
                      className="h-10 bg-white"
                    />
                    <Input
                      placeholder="Recipient Name *"
                      value={addrForm.recipientName}
                      onChange={(e) =>
                        setAddrForm((p) => ({ ...p, recipientName: e.target.value }))
                      }
                      className="h-10 bg-white"
                    />
                    <Input
                      placeholder="10-digit Mobile *"
                      inputMode="numeric"
                      value={addrForm.phone}
                      onChange={(e) => setAddrForm((p) => ({ ...p, phone: e.target.value }))}
                      className="h-10 bg-white"
                    />
                  </div>
                  <Input
                    placeholder="Flat / House No. / Street *"
                    value={addrForm.line1}
                    onChange={(e) => setAddrForm((p) => ({ ...p, line1: e.target.value }))}
                    className="h-10 bg-white"
                  />
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <Input
                      placeholder="Area / Landmark"
                      value={addrForm.line2}
                      onChange={(e) => setAddrForm((p) => ({ ...p, line2: e.target.value }))}
                      className="h-10 bg-white"
                    />
                    <Input
                      placeholder="City *"
                      value={addrForm.city}
                      onChange={(e) => setAddrForm((p) => ({ ...p, city: e.target.value }))}
                      className="h-10 bg-white"
                    />
                    <Input
                      placeholder="6-digit Pincode *"
                      inputMode="numeric"
                      maxLength={6}
                      value={addrForm.pincode}
                      onChange={(e) => setAddrForm((p) => ({ ...p, pincode: e.target.value }))}
                      className="h-10 bg-white"
                    />
                  </div>
                  <Button
                    type="button"
                    disabled={addrBusy}
                    onClick={(ev) => void handleAddAddress(ev)}
                    className="min-h-[40px] bg-[#16B8A6] text-white hover:bg-[#139c8d]"
                  >
                    {addrBusy ? "Saving..." : "Save & Select Address"}
                  </Button>
                </div>
              ) : null}

              {addresses.length === 0 ? (
                <p className="mt-3 text-xs text-slate-600">
                  No saved addresses yet. Click &ldquo;Add New Address&rdquo; above to add one.
                </p>
              ) : (
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {addresses.map((addr) => {
                    const selected = addr.id === selectedAddressId;
                    return (
                      <button
                        type="button"
                        key={addr.id}
                        onClick={() => {
                          setSelectedAddressId(addr.id);
                          setIdempotencyKey(generateAttemptIdempotencyKey());
                        }}
                        className={`rounded-xl border p-3 text-left transition ${
                          selected
                            ? "border-[#16B8A6] bg-[#16B8A6]/5"
                            : "border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1 text-xs font-bold uppercase text-[#172B4D]">
                            <MapPin className="h-3.5 w-3.5 text-[#16B8A6]" aria-hidden="true" />
                            {addr.label}
                          </span>
                          {addr.isServiceable !== false ? (
                            <Badge
                              variant="secondary"
                              className="bg-emerald-50 text-[10px] text-emerald-700"
                            >
                              Serviceable
                            </Badge>
                          ) : (
                            <Badge
                              variant="secondary"
                              className="bg-amber-50 text-[10px] text-amber-800"
                            >
                              Outside Area
                            </Badge>
                          )}
                        </div>
                        <div className="mt-1.5 text-xs font-semibold text-[#172B4D]">
                          {addr.recipientName}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600">
                          {addr.line1}
                          {addr.line2 ? `, ${addr.line2}` : ""}, {addr.city} — {addr.pincode}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#172B4D]">
                2. Pickup Store Location
              </h2>
              <p className="mt-1.5 text-sm font-semibold text-[#172B4D]">{store.name}</p>
              {store.address ? (
                <p className="mt-0.5 text-xs text-slate-600">{store.address}</p>
              ) : null}
              <p className="mt-1 text-xs text-slate-500">
                Your items will be packed and held for pickup once the store confirms your order.
              </p>
            </section>
          )}

          {/* Step 3: Payment Method & Notes */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[#172B4D]">
              3. Payment Option &amp; Notes
            </h2>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setPaymentMethod("COD")}
                className={`flex min-h-[54px] items-center gap-2.5 rounded-xl border p-3 text-left ${
                  paymentMethod === "COD"
                    ? "border-[#16B8A6] bg-[#16B8A6]/5"
                    : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <Banknote className="h-5 w-5 shrink-0 text-[#16B8A6]" aria-hidden="true" />
                <div>
                  <div className="text-xs font-bold text-[#172B4D]">
                    {fulfillmentType === "DELIVERY" ? "Cash / UPI on Delivery" : "Cash at Pickup"}
                  </div>
                  <div className="text-[11px] text-slate-500">Pay after checking your items</div>
                </div>
              </button>

              {fulfillmentType === "PICKUP" ? (
                <button
                  type="button"
                  onClick={() => setPaymentMethod("PAY_AT_STORE")}
                  className={`flex min-h-[54px] items-center gap-2.5 rounded-xl border p-3 text-left ${
                    paymentMethod === "PAY_AT_STORE"
                      ? "border-[#16B8A6] bg-[#16B8A6]/5"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Store className="h-5 w-5 shrink-0 text-[#16B8A6]" aria-hidden="true" />
                  <div>
                    <div className="text-xs font-bold text-[#172B4D]">Pay at Store Counter</div>
                    <div className="text-[11px] text-slate-500">Cash or UPI at shop counter</div>
                  </div>
                </button>
              ) : null}
            </div>

            <div className="mt-3">
              <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                Instructions for shopkeeper (optional)
              </label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={500}
                placeholder="e.g., Call on arrival, pack loose atta in double bag"
                className="h-10"
              />
            </div>
          </section>
        </div>

        {/* Summary & Place Order CTA */}
        <div>
          <div className="sticky top-20 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h2 className="text-base font-bold text-[#172B4D]">
              Order Summary ({initialCart.itemCount} items)
            </h2>

            <div className="mt-3 max-h-56 space-y-2 overflow-y-auto border-b border-slate-100 pb-3 text-xs">
              {initialCart.items.map((line) => (
                <div key={line.itemId} className="flex items-start justify-between gap-2">
                  <span className="text-slate-700">
                    {line.unitQty} {line.unitSymbol} × {line.productName}
                  </span>
                  <span className="shrink-0 font-semibold text-[#172B4D]">₹{line.lineTotal}</span>
                </div>
              ))}
            </div>

            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between text-slate-700">
                <dt>Items Subtotal</dt>
                <dd className="font-semibold text-[#172B4D]">₹{initialCart.itemsSubtotal}</dd>
              </div>

              {Number(initialCart.totalMrpSavings) > 0 ? (
                <div className="flex items-center justify-between text-emerald-700">
                  <dt>MRP Savings</dt>
                  <dd className="font-semibold">- ₹{initialCart.totalMrpSavings}</dd>
                </div>
              ) : null}

              <div className="flex items-center justify-between text-slate-700">
                <dt>Delivery Fee</dt>
                <dd className="font-semibold text-[#172B4D]">
                  {Number(deliveryFee) === 0 ? (
                    <span className="text-emerald-700">Free</span>
                  ) : (
                    `₹${deliveryFee}`
                  )}
                </dd>
              </div>

              <div className="border-t border-slate-200 pt-2.5">
                <div className="flex items-center justify-between text-base font-bold text-[#172B4D]">
                  <dt>Payable Total</dt>
                  <dd>₹{payableTotal}</dd>
                </div>
              </div>
            </dl>

            <Button
              type="submit"
              disabled={submitting || Boolean(blockedReason)}
              className="mt-4 min-h-[48px] w-full bg-[#16B8A6] text-base font-bold text-white hover:bg-[#139c8d] disabled:bg-slate-300 disabled:text-slate-600"
            >
              {submitting ? "Reserving Stock..." : `Place Order · ₹${payableTotal}`}
            </Button>

            <p className="mt-2.5 text-center text-[11px] text-slate-500">
              Stock is reserved atomically once you place your order. No online payment charged now.
            </p>
          </div>
        </div>
      </form>
    </main>
  );
}
