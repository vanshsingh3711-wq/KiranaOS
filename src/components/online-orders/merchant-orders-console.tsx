"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  MapPin,
  Package,
  PackageCheck,
  Phone,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  ShoppingBag,
  Truck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import type {
  MerchantOrderDetailDto,
  MerchantOrderSummaryDto,
} from "@/modules/online-orders/merchant-orders.service";
import type { OnlineOrderStatus } from "@prisma/client";

export interface SubstituteOptionDto {
  id: string;
  name: string;
  sellingPrice: string;
  unitSymbol: string;
}

const STATUS_BADGE_MAP: Record<OnlineOrderStatus, { label: string; className: string }> = {
  PENDING: { label: "New Order", className: "bg-amber-100 text-amber-900 border-amber-300" },
  ACCEPTED: { label: "Accepted", className: "bg-sky-100 text-sky-900 border-sky-300" },
  PREPARING: { label: "Packing", className: "bg-indigo-100 text-indigo-900 border-indigo-300" },
  READY_FOR_PICKUP: {
    label: "Ready for Pickup",
    className: "bg-[#16B8A6]/15 text-[#0e7c70] border-[#16B8A6]/40",
  },
  DISPATCHED: {
    label: "Out for Delivery",
    className: "bg-blue-100 text-blue-900 border-blue-300",
  },
  DELIVERED: { label: "Delivered", className: "bg-emerald-100 text-emerald-900 border-emerald-300" },
  REJECTED: { label: "Rejected", className: "bg-red-100 text-red-900 border-red-300" },
  CANCELLED: { label: "Cancelled", className: "bg-slate-200 text-slate-700 border-slate-300" },
};

type FilterTab = "ALL" | OnlineOrderStatus;

export function MerchantOrdersConsole({
  storeName,
  initialItems,
  initialCounts,
  canCancel,
  canRefund,
  substituteOptions,
}: {
  storeName: string;
  initialItems: MerchantOrderSummaryDto[];
  initialCounts: Record<OnlineOrderStatus, number>;
  canCancel: boolean;
  canRefund: boolean;
  substituteOptions: SubstituteOptionDto[];
}) {
  const { toast } = useToast();

  const [items, setItems] = React.useState<MerchantOrderSummaryDto[]>(initialItems);
  const [counts, setCounts] = React.useState<Record<OnlineOrderStatus, number>>(initialCounts);
  const [statusFilter, setStatusFilter] = React.useState<FilterTab>("ALL");
  const [search, setSearch] = React.useState("");
  const [loadingList, setLoadingList] = React.useState(false);

  const [selectedId, setSelectedId] = React.useState<string | null>(initialItems[0]?.id ?? null);
  const [detail, setDetail] = React.useState<MerchantOrderDetailDto | null>(null);
  const [actionBusy, setActionBusy] = React.useState(false);

  // Modals
  const [reasonModal, setReasonModal] = React.useState<{
    mode: "reject" | "cancel" | "refund";
    orderId: string;
  } | null>(null);
  const [reasonText, setReasonText] = React.useState("");
  const [dispatchNote, setDispatchNote] = React.useState("");
  const [collectChannel, setCollectChannel] = React.useState<"CASH" | "UPI" | "CARD" | "BANK_TRANSFER">("CASH");
  const [collectRef, setCollectRef] = React.useState("");

  // Prepare / Weigh & Substitute state
  const [prepOpen, setPrepOpen] = React.useState(false);
  const [prepNote, setPrepNote] = React.useState("");
  const [prepLines, setPrepLines] = React.useState<
    Array<{
      orderItemId: string;
      productName: string;
      unitSymbol: string;
      orderedUnitQty: string;
      actualUnitQty: string;
      status: "ORDERED" | "PACKED" | "SUBSTITUTED" | "OUT_OF_STOCK";
      substituteProductId: string;
    }>
  >([]);

  const fetchList = React.useCallback(
    async (tab: FilterTab, q: string) => {
      setLoadingList(true);
      try {
        const sp = new URLSearchParams();
        if (tab !== "ALL") sp.set("status", tab);
        if (q.trim()) sp.set("search", q.trim());
        const res = await fetch(`/api/v1/online-orders?${sp.toString()}`);
        const json = await res.json();
        if (res.ok) {
          setItems(json.data.items);
          setCounts(json.data.countsByStatus);
        }
      } finally {
        setLoadingList(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    if (!selectedId) return;
    let active = true;
    void fetch(`/api/v1/online-orders/${selectedId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (active && json?.data) {
          setDetail(json.data);
          setDispatchNote(json.data.assignedDeliveryNote ?? "");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedId]);

  function openPrepModal(order: MerchantOrderDetailDto) {
    setPrepNote(order.adjustmentNote ?? "");
    setPrepLines(
      order.items.map((item) => ({
        orderItemId: item.id,
        productName: item.productName,
        unitSymbol: item.unitSymbol,
        orderedUnitQty: item.orderedUnitQty,
        actualUnitQty: item.actualUnitQty,
        status: item.status === "CANCELLED" ? "OUT_OF_STOCK" : item.status,
        substituteProductId: item.substituteProductId ?? "",
      })),
    );
    setPrepOpen(true);
  }

  async function runOrderAction(
    url: string,
    method: "POST" | "PATCH",
    body?: unknown,
    successTitle?: string,
    withIdempotencyKey?: boolean,
  ) {
    setActionBusy(true);
    try {
      const headers: Record<string, string> = {};
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (withIdempotencyKey) {
        headers["Idempotency-Key"] =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      }
      const res = await fetch(url, {
        method,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Action failed",
          description: json?.error?.message ?? "Unable to update order status.",
          variant: "destructive",
        });
        return false;
      }
      setDetail(json.data);
      toast({ title: successTitle ?? "Order updated" });
      await fetchList(statusFilter, search);
      return true;
    } catch {
      toast({ title: "Network error", variant: "destructive" });
      return false;
    } finally {
      setActionBusy(false);
    }
  }

  async function handleSavePreparation(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    const ok = await runOrderAction(
      `/api/v1/online-orders/${detail.id}/prepare`,
      "PATCH",
      {
        adjustmentNote: prepNote.trim() || undefined,
        items: prepLines.map((l) => ({
          orderItemId: l.orderItemId,
          status: l.status,
          actualUnitQty: l.status === "OUT_OF_STOCK" ? "0" : l.actualUnitQty,
          substituteProductId: l.substituteProductId ? l.substituteProductId : null,
        })),
      },
      "Packing & quantities updated",
    );
    if (ok) {
      setPrepOpen(false);
    }
  }

  const tabs: Array<{ key: FilterTab; label: string; count?: number }> = [
    { key: "ALL", label: "All" },
    { key: "PENDING", label: "New", count: counts.PENDING },
    { key: "ACCEPTED", label: "Accepted", count: counts.ACCEPTED },
    { key: "PREPARING", label: "Packing", count: counts.PREPARING },
    { key: "READY_FOR_PICKUP", label: "Pickup Ready", count: counts.READY_FOR_PICKUP },
    { key: "DISPATCHED", label: "Dispatched", count: counts.DISPATCHED },
    { key: "DELIVERED", label: "Delivered", count: counts.DELIVERED },
    { key: "CANCELLED", label: "Cancelled", count: counts.CANCELLED },
  ];

  const cleanWaPhone = detail?.customerPhone.replace(/\D/g, "") ?? "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-[#172B4D]">Online Store Orders</h1>
          <p className="text-xs text-slate-500">
            Accept incoming orders for {storeName}, pack &amp; weigh loose goods, and dispatch pickup or delivery.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loadingList}
          onClick={() => void fetchList(statusFilter, search)}
          className="min-h-[38px]"
        >
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`} />
          Refresh Queue
        </Button>
      </div>

      {/* Filter tabs + search */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.key);
                  void fetchList(tab.key, search);
                }}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                  active
                    ? "bg-[#172B4D] text-white"
                    : "bg-[#F4F7FA] text-[#172B4D] hover:bg-slate-200/70"
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && tab.count > 0 ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      active ? "bg-[#16B8A6] text-white" : "bg-white text-[#172B4D]"
                    }`}
                  >
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchList(statusFilter, search);
          }}
          className="flex items-center gap-1.5"
        >
          <div className="relative flex-1 sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Order #, phone, pincode"
              className="h-9 pl-8 text-xs"
            />
          </div>
          <Button type="submit" size="sm" variant="secondary" className="h-9 text-xs">
            Find
          </Button>
        </form>
      </div>

      {/* Main queue split pane */}
      <div className="grid gap-4 lg:grid-cols-[1fr_1.45fr]">
        {/* Order list */}
        <div className="space-y-2.5">
          {items.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
              <ShoppingBag className="mx-auto mb-2 h-8 w-8 text-slate-300" />
              <div className="text-sm font-bold text-[#172B4D]">No online orders found</div>
              <p className="mt-1 text-xs text-slate-500">
                New customer storefront checkouts will appear here automatically.
              </p>
            </div>
          ) : (
            items.map((o) => {
              const badge = STATUS_BADGE_MAP[o.orderStatus];
              const isSelected = o.id === selectedId;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setSelectedId(o.id)}
                  className={`w-full rounded-xl border p-3.5 text-left transition ${
                    isSelected
                      ? "border-[#16B8A6] bg-[#16B8A6]/5 shadow-xs"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-[#172B4D]">{o.orderNumber}</span>
                        <Badge variant="outline" className={`text-[10px] ${badge.className}`}>
                          {badge.label}
                        </Badge>
                        {o.requiresCustomerApproval ? (
                          <Badge className="bg-amber-600 text-[10px] text-white hover:bg-amber-600">
                            Approval Pending
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-1 text-xs text-slate-600">
                        {o.customerName || "Customer"} · +{o.customerPhone}
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-sm font-bold text-[#172B4D]">
                        ₹{o.adjustedGrandTotal ?? o.grandTotal}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {o.fulfillmentType === "DELIVERY" ? "Delivery" : "Pickup"} · {o.itemCount} items
                      </div>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Selected Order Detail Workbench */}
        <div>
          {!selectedId || !detail || detail.id !== selectedId ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              {selectedId
                ? "Loading order details..."
                : "Select an order from the queue to inspect or process."}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-[#172B4D]">{detail.orderNumber}</h2>
                    <Badge
                      variant="outline"
                      className={STATUS_BADGE_MAP[detail.orderStatus].className}
                    >
                      {STATUS_BADGE_MAP[detail.orderStatus].label}
                    </Badge>
                    <Badge variant="secondary" className="text-xs">
                      {detail.paymentMethod} · {detail.paymentStatus}
                    </Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                    <span>
                      <Clock className="mr-1 inline h-3.5 w-3.5" />
                      {new Date(detail.createdAt).toLocaleString("en-IN")}
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium text-[#172B4D]">
                      <Phone className="h-3.5 w-3.5 text-[#16B8A6]" />+{detail.customerPhone}
                    </span>
                    {cleanWaPhone ? (
                      <a
                        href={`https://wa.me/${cleanWaPhone}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#16B8A6] hover:underline"
                      >
                        Message on WhatsApp
                      </a>
                    ) : null}
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-lg font-bold text-[#172B4D]">
                    ₹{detail.adjustedGrandTotal ?? detail.grandTotal}
                  </div>
                  {detail.adjustedGrandTotal &&
                  detail.adjustedGrandTotal !== detail.grandTotal ? (
                    <div className="text-xs text-slate-500">
                      Original: ₹{detail.grandTotal}
                    </div>
                  ) : null}
                </div>
              </div>

              {detail.requiresCustomerApproval ? (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <strong>Awaiting Customer Price Approval:</strong> Weighed/substituted total is{" "}
                    <strong>₹{detail.adjustedGrandTotal}</strong> (up from ₹{detail.grandTotal}).
                    Customer must approve on their storefront before marking Ready or Dispatched.
                  </div>
                </div>
              ) : null}

              {/* Address or Pickup Box */}
              <div className="mt-4 rounded-xl border border-slate-200 bg-[#F4F7FA] p-3 text-xs">
                {detail.fulfillmentType === "DELIVERY" ? (
                  <div className="flex items-start gap-2">
                    <Truck className="mt-0.5 h-4 w-4 shrink-0 text-[#16B8A6]" />
                    <div>
                      <div className="font-bold text-[#172B4D]">
                        Home Delivery · Pincode {detail.deliveryPincode}
                      </div>
                      {detail.deliveryAddress ? (
                        <div className="mt-0.5 text-slate-700">
                          {String(detail.deliveryAddress.recipientName ?? "")} (
                          {String(detail.deliveryAddress.phone ?? "")}) —{" "}
                          {String(detail.deliveryAddress.line1 ?? "")}
                          {detail.deliveryAddress.line2
                            ? `, ${String(detail.deliveryAddress.line2)}`
                            : ""}
                          , {String(detail.deliveryAddress.city ?? "")}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 font-semibold text-[#172B4D]">
                    <MapPin className="h-4 w-4 text-[#16B8A6]" />
                    <span>Customer Store Pickup</span>
                  </div>
                )}
                {detail.customerNotes ? (
                  <div className="mt-2 border-t border-slate-200 pt-1.5 text-slate-700">
                    <strong>Customer Note:</strong> {detail.customerNotes}
                  </div>
                ) : null}
                {detail.rejectionOrCancelReason ? (
                  <div className="mt-2 border-t border-slate-200 pt-1.5 text-red-700">
                    <strong>Reason:</strong> {detail.rejectionOrCancelReason}
                  </div>
                ) : null}
              </div>

              {/* Action Controls */}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {detail.orderStatus === "PENDING" ? (
                  <>
                    <Button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void runOrderAction(
                          `/api/v1/online-orders/${detail.id}/accept`,
                          "POST",
                          undefined,
                          "Order accepted & stock hold extended",
                        )
                      }
                      className="min-h-[40px] bg-[#16B8A6] text-white hover:bg-[#139c8d]"
                    >
                      <CheckCircle2 className="mr-1.5 h-4 w-4" />
                      Accept Order
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={actionBusy}
                      onClick={() => {
                        setReasonText("");
                        setReasonModal({ mode: "reject", orderId: detail.id });
                      }}
                      className="min-h-[40px] border-red-200 text-red-700 hover:bg-red-50"
                    >
                      <XCircle className="mr-1.5 h-4 w-4" />
                      Reject Order
                    </Button>
                  </>
                ) : null}

                {detail.orderStatus === "ACCEPTED" || detail.orderStatus === "PREPARING" ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={actionBusy}
                      onClick={() => openPrepModal(detail)}
                      className="min-h-[40px] border-[#172B4D] text-[#172B4D]"
                    >
                      <Scale className="mr-1.5 h-4 w-4" />
                      Pack / Weigh / Substitute
                    </Button>

                    {detail.fulfillmentType === "PICKUP" ? (
                      <Button
                        type="button"
                        disabled={actionBusy || detail.requiresCustomerApproval}
                        onClick={() =>
                          void runOrderAction(
                            `/api/v1/online-orders/${detail.id}/ready-pickup`,
                            "POST",
                            undefined,
                            "Marked Ready for Pickup",
                          )
                        }
                        className="min-h-[40px] bg-[#16B8A6] text-white hover:bg-[#139c8d] disabled:bg-slate-300"
                      >
                        <PackageCheck className="mr-1.5 h-4 w-4" />
                        Mark Ready for Pickup
                      </Button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Input
                          value={dispatchNote}
                          onChange={(e) => setDispatchNote(e.target.value)}
                          placeholder="Rider / dispatch note"
                          className="h-10 w-44 text-xs"
                        />
                        <Button
                          type="button"
                          disabled={actionBusy || detail.requiresCustomerApproval}
                          onClick={() =>
                            void runOrderAction(
                              `/api/v1/online-orders/${detail.id}/dispatch`,
                              "POST",
                              { assignedDeliveryNote: dispatchNote.trim() || undefined },
                              "Order dispatched",
                            )
                          }
                          className="min-h-[40px] bg-[#16B8A6] text-white hover:bg-[#139c8d] disabled:bg-slate-300"
                        >
                          <Truck className="mr-1.5 h-4 w-4" />
                          Dispatch Delivery
                        </Button>
                      </div>
                    )}
                  </>
                ) : null}

                {detail.orderStatus === "READY_FOR_PICKUP" ||
                detail.orderStatus === "DISPATCHED" ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#16B8A6]/40 bg-[#16B8A6]/5 p-2.5">
                    <select
                      value={collectChannel}
                      onChange={(e) =>
                        setCollectChannel(
                          e.target.value as "CASH" | "UPI" | "CARD" | "BANK_TRANSFER",
                        )
                      }
                      aria-label="Payment channel collected"
                      className="h-10 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#172B4D]"
                    >
                      <option value="CASH">Cash</option>
                      <option value="UPI">UPI</option>
                      <option value="CARD">Card</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                    </select>
                    <Input
                      value={collectRef}
                      onChange={(e) => setCollectRef(e.target.value)}
                      placeholder="Ref # (optional)"
                      className="h-10 w-36 bg-white text-xs"
                    />
                    <Button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void runOrderAction(
                          `/api/v1/online-orders/${detail.id}/deliver`,
                          "POST",
                          {
                            paymentChannel: collectChannel,
                            referenceNumber: collectRef.trim() || undefined,
                          },
                          `Delivered & settled ₹${detail.grandTotal} via ${collectChannel}`,
                          true,
                        )
                      }
                      className="min-h-[40px] bg-[#16B8A6] text-white hover:bg-[#139c8d]"
                    >
                      <CheckCircle2 className="mr-1.5 h-4 w-4" />
                      Mark Delivered &amp; Collect ₹{detail.grandTotal}
                    </Button>
                  </div>
                ) : null}

                {detail.saleId ? (
                  <Button asChild variant="outline" size="sm" className="min-h-[40px]">
                    <Link href={`/sales/${detail.saleId}`}>
                      <FileText className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
                      View Invoice
                    </Link>
                  </Button>
                ) : null}

                {canRefund && detail.orderStatus === "DELIVERED" && detail.saleId ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={actionBusy}
                    onClick={() => {
                      setReasonText("");
                      setReasonModal({ mode: "refund", orderId: detail.id });
                    }}
                    className="min-h-[40px] border-red-200 text-red-700 hover:bg-red-50"
                  >
                    <RotateCcw className="mr-1.5 h-4 w-4" />
                    Refund &amp; Void Bill
                  </Button>
                ) : null}

                {canCancel &&
                detail.orderStatus !== "PENDING" &&
                detail.orderStatus !== "DELIVERED" &&
                detail.orderStatus !== "REJECTED" &&
                detail.orderStatus !== "CANCELLED" ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={actionBusy}
                    onClick={() => {
                      setReasonText("");
                      setReasonModal({ mode: "cancel", orderId: detail.id });
                    }}
                    className="ml-auto min-h-[40px] border-red-200 text-red-700 hover:bg-red-50"
                  >
                    Cancel Order
                  </Button>
                ) : null}
              </div>

              {/* Order Items Table */}
              <div className="mt-5">
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#172B4D]">
                  Ordered Items
                </h3>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {detail.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Package className="h-3.5 w-3.5 text-slate-400" />
                          <span className="font-semibold text-[#172B4D]">
                            {item.substituteProductName ?? item.productName}
                          </span>
                          {item.isLoose ? (
                            <Badge variant="secondary" className="text-[10px]">
                              Loose
                            </Badge>
                          ) : null}
                          {item.status !== "ORDERED" ? (
                            <Badge variant="outline" className="text-[10px]">
                              {item.status}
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
                          {item.substituteProductName ? (
                            <span className="ml-2 text-amber-800">
                              (Substituted from {item.productName})
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="text-right font-bold text-[#172B4D]">₹{item.lineTotal}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Event Timeline */}
              <div className="mt-5">
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#172B4D]">
                  Activity Timeline
                </h3>
                <div className="space-y-1.5 text-xs">
                  {detail.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-start justify-between gap-2 rounded-lg bg-[#F4F7FA] px-3 py-2"
                    >
                      <div>
                        <span className="font-bold text-[#172B4D]">{ev.toStatus}</span>
                        <span className="ml-1.5 text-slate-500">({ev.actorType})</span>
                        {ev.note ? <div className="text-slate-600">{ev.note}</div> : null}
                      </div>
                      <span className="shrink-0 text-[11px] text-slate-400">
                        {new Date(ev.createdAt).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Reject / Cancel Modal */}
      <Dialog open={Boolean(reasonModal)} onOpenChange={(o) => !o && setReasonModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {reasonModal?.mode === "reject"
                ? "Reject Online Order"
                : reasonModal?.mode === "refund"
                  ? "Refund & Void Delivered Order"
                  : "Cancel Online Order"}
            </DialogTitle>
            <DialogDescription>
              {reasonModal?.mode === "refund"
                ? "Voids the linked sales invoice, restores inventory at frozen COGS, and posts balanced GL/Cashbook refund entries."
                : "Reserved stock will be immediately released back to available inventory."}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!reasonModal) return;
              const ok = await runOrderAction(
                `/api/v1/online-orders/${reasonModal.orderId}/${reasonModal.mode}`,
                "POST",
                { reason: reasonText },
                reasonModal.mode === "reject"
                  ? "Order rejected"
                  : reasonModal.mode === "refund"
                    ? "Order refunded & invoice voided"
                    : "Order cancelled",
                reasonModal.mode === "refund",
              );
              if (ok) setReasonModal(null);
            }}
            className="space-y-3"
          >
            <Input
              required
              minLength={2}
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
              placeholder="e.g., Item out of stock / Area out of reach"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReasonModal(null)}>
                Close
              </Button>
              <Button type="submit" variant="destructive" disabled={actionBusy}>
                Confirm
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Pack / Weigh / Substitute Modal */}
      <Dialog open={prepOpen} onOpenChange={setPrepOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Pack, Weigh &amp; Substitute Items</DialogTitle>
            <DialogDescription>
              Enter actual weighed quantities or select a substitute. If the bill total increases,
              the customer will be prompted to approve before dispatch or pickup.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSavePreparation} className="space-y-3">
            <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
              {prepLines.map((line, idx) => (
                <div
                  key={line.orderItemId}
                  className="rounded-xl border border-slate-200 bg-[#F4F7FA] p-3 text-xs"
                >
                  <div className="font-bold text-[#172B4D]">
                    {line.productName} (Ordered: {line.orderedUnitQty} {line.unitSymbol})
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block font-semibold text-slate-600">Status</label>
                      <select
                        value={line.status}
                        onChange={(e) => {
                          const val = e.target.value as
                            | "ORDERED"
                            | "PACKED"
                            | "SUBSTITUTED"
                            | "OUT_OF_STOCK";
                          setPrepLines((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, status: val } : row)),
                          );
                        }}
                        className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-xs"
                      >
                        <option value="PACKED">Packed</option>
                        <option value="ORDERED">Ordered</option>
                        <option value="SUBSTITUTED">Substituted</option>
                        <option value="OUT_OF_STOCK">Out of Stock (Remove)</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block font-semibold text-slate-600">
                        Actual Qty ({line.unitSymbol})
                      </label>
                      <Input
                        type="text"
                        disabled={line.status === "OUT_OF_STOCK"}
                        value={line.status === "OUT_OF_STOCK" ? "0" : line.actualUnitQty}
                        onChange={(e) =>
                          setPrepLines((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, actualUnitQty: e.target.value } : row,
                            ),
                          )
                        }
                        className="h-9 bg-white text-xs"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block font-semibold text-slate-600">
                        Substitute Item (optional)
                      </label>
                      <select
                        disabled={line.status === "OUT_OF_STOCK"}
                        value={line.substituteProductId}
                        onChange={(e) => {
                          const subId = e.target.value;
                          setPrepLines((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    substituteProductId: subId,
                                    status: subId ? "SUBSTITUTED" : "PACKED",
                                  }
                                : row,
                            ),
                          );
                        }}
                        className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-xs"
                      >
                        <option value="">— Keep original —</option>
                        {substituteOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.name} (₹{opt.sellingPrice}/{opt.unitSymbol})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                Packing / Weight Note for Customer
              </label>
              <Input
                value={prepNote}
                onChange={(e) => setPrepNote(e.target.value)}
                placeholder="e.g., Loose toor dal weighed 1.050 kg cleanly"
                className="h-9 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => setPrepOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={actionBusy}
                className="bg-[#16B8A6] text-white hover:bg-[#139c8d]"
              >
                Save Packing Update
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
