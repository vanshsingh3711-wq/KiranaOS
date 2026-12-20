"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  IndianRupee,
  Lock,
  Phone,
  Receipt,
  Search,
  ShoppingBag,
  Store,
  Wallet,
} from "lucide-react";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type {
  PublicPassbookResult,
  PublicPassbookUnlockedData,
} from "@/modules/customers/passbook.service";

export function PublicPassbookView({ initialData }: { initialData: PublicPassbookResult }) {
  const router = useRouter();
  const [last4, setLast4] = React.useState("");
  const [verifying, setVerifying] = React.useState(false);
  const [verifyError, setVerifyError] = React.useState<string | null>(null);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await fetch(`/api/public/khata/${encodeURIComponent(initialData.token)}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ last4 }),
      });
      const json = (await res.json()) as { ok: boolean; error?: { message?: string } };
      if (!res.ok || !json.ok) {
        setVerifyError(json.error?.message ?? "Invalid 4 digits. Please try again.");
        return;
      }
      router.refresh();
    } catch {
      setVerifyError("Network error while verifying number. Please try again.");
    } finally {
      setVerifying(false);
    }
  }

  if (initialData.status === "LOCKED") {
    return (
      <div className="min-h-screen bg-[#F4F7FA] px-4 py-8">
        <div className="mx-auto max-w-md space-y-5">
          <div className="rounded-2xl bg-[#172B4D] p-5 text-white shadow-md">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#16B8A6] text-white">
                <Store className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold">{initialData.store.name}</h1>
                <p className="text-xs text-slate-300">Digital Customer Khata &amp; Bills</p>
              </div>
            </div>
            {initialData.store.address ? (
              <p className="mt-3 text-xs text-slate-300">{initialData.store.address}</p>
            ) : null}
          </div>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base text-[#172B4D]">
                <Lock className="h-4 w-4 text-[#16B8A6]" />
                Verify to View Your Passbook
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg bg-[#F4F7FA] p-3 text-xs text-slate-600">
                Account: <strong className="text-[#172B4D]">{initialData.maskedCustomerName}</strong>
                {initialData.maskedPhone ? (
                  <span className="ml-1 font-mono">({initialData.maskedPhone})</span>
                ) : null}
              </div>

              <form onSubmit={handleUnlock} className="space-y-3">
                <div className="space-y-1.5">
                  <label htmlFor="khata-last4" className="text-xs font-semibold text-[#172B4D]">
                    Enter last 4 digits of your registered mobile number
                  </label>
                  <Input
                    id="khata-last4"
                    type="tel"
                    inputMode="numeric"
                    maxLength={4}
                    value={last4}
                    onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder="e.g. 5112"
                    className="h-12 text-center text-xl font-bold tracking-[0.4em]"
                    required
                    autoFocus
                  />
                </div>

                {verifyError ? (
                  <div
                    role="alert"
                    className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700"
                  >
                    {verifyError}
                  </div>
                ) : null}

                <Button
                  type="submit"
                  disabled={verifying || last4.length !== 4}
                  className="h-11 w-full bg-[#16B8A6] text-sm font-bold text-white hover:bg-[#13a090]"
                >
                  {verifying ? "Checking..." : "Open My Khata & Bills"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return <PublicPassbookUnlocked key={initialData.token} initialData={initialData} />;
}

function PublicPassbookUnlocked({ initialData }: { initialData: PublicPassbookUnlockedData }) {
  const [activeTab, setActiveTab] = React.useState<"BILLS" | "LEDGER" | "PAYMENTS">("BILLS");
  const [billSearch, setBillSearch] = React.useState("");
  const [expandedBillId, setExpandedBillId] = React.useState<string | null>(
    initialData.bills[0]?.id ?? null,
  );

  const { store, customer, summary, bills, payments, ledgerEntries } = initialData;
  const dueNum = Number(customer.currentBalance);
  const hasDue = dueNum > 0;

  const q = billSearch.trim().toLowerCase();
  const filteredBills = !q
    ? bills
    : bills.filter((b) => {
        if ((b.invoiceNumber ?? "").toLowerCase().includes(q)) return true;
        return b.items.some((it) => it.productName.toLowerCase().includes(q));
      });

  return (
    <div className="min-h-screen bg-[#F4F7FA] pb-12">
      {/* Midnight Blue Header Banner */}
      <header className="bg-[#172B4D] px-4 py-5 text-white shadow-md">
        <div className="mx-auto flex max-w-2xl items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Store className="h-5 w-5 shrink-0 text-[#16B8A6]" />
              <h1 className="truncate text-lg font-bold">{store.name}</h1>
            </div>
            {store.address ? (
              <p className="mt-1 text-xs text-slate-300">{store.address}</p>
            ) : null}
            {store.gstin ? (
              <p className="mt-0.5 text-[11px] text-slate-400">GSTIN: {store.gstin}</p>
            ) : null}
          </div>
          {store.phone ? (
            <Button
              asChild
              size="sm"
              variant="outline"
              className="h-9 shrink-0 border-white/25 bg-white/10 text-xs text-white hover:bg-white/20 hover:text-white"
            >
              <a href={`tel:${store.phone}`}>
                <Phone className="mr-1.5 h-3.5 w-3.5 text-[#16B8A6]" />
                Call Shop
              </a>
            </Button>
          ) : null}
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 px-3.5 pt-4 sm:px-4">
        {/* Customer Hero Balance Card */}
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardContent className="space-y-4 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Customer Khata Passbook
                </p>
                <h2 className="text-xl font-bold text-[#172B4D]">{customer.name}</h2>
                {customer.phone ? (
                  <p className="text-xs text-slate-500">{customer.phone}</p>
                ) : null}
              </div>

              <div className="text-right">
                <p className="text-xs font-medium text-slate-500">
                  {hasDue ? "Pending Udhaar Due" : "Account Status"}
                </p>
                <div
                  className={`text-2xl font-extrabold tabular-nums ${
                    hasDue ? "text-amber-700" : "text-emerald-700"
                  }`}
                >
                  {hasDue ? <MoneyDisplay amount={customer.currentBalance} /> : "₹0.00 Settled"}
                </div>
              </div>
            </div>

            {customer.upiPayUrl && hasDue ? (
              <Button
                asChild
                className="h-11 w-full bg-[#16B8A6] text-sm font-bold text-white hover:bg-[#13a090]"
              >
                <a href={customer.upiPayUrl}>
                  <IndianRupee className="mr-1.5 h-4 w-4" />
                  Pay ₹{customer.currentBalance} via UPI App
                </a>
              </Button>
            ) : null}

            <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#F4F7FA] p-3 text-center">
              <div>
                <p className="text-[11px] text-slate-500">Bills</p>
                <p className="text-sm font-bold text-[#172B4D] tabular-nums">
                  {summary.totalBillsCount}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Total Bought</p>
                <p className="text-sm font-bold text-[#172B4D] tabular-nums">
                  <MoneyDisplay amount={summary.totalSpentAmount} />
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Total Paid</p>
                <p className="text-sm font-bold text-emerald-700 tabular-nums">
                  <MoneyDisplay amount={summary.totalPaidAmount} />
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Tab Navigation */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setActiveTab("BILLS")}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
              activeTab === "BILLS"
                ? "bg-[#172B4D] text-white"
                : "text-[#172B4D] hover:bg-[#F4F7FA]"
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            Bills ({bills.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("LEDGER")}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
              activeTab === "LEDGER"
                ? "bg-[#172B4D] text-white"
                : "text-[#172B4D] hover:bg-[#F4F7FA]"
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            Khata ({ledgerEntries.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("PAYMENTS")}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
              activeTab === "PAYMENTS"
                ? "bg-[#172B4D] text-white"
                : "text-[#172B4D] hover:bg-[#F4F7FA]"
            }`}
          >
            <Wallet className="h-3.5 w-3.5" />
            Paid ({payments.length})
          </button>
        </div>

        {/* Tab 1: Itemized Purchases & Bills */}
        {activeTab === "BILLS" ? (
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={billSearch}
                onChange={(e) => setBillSearch(e.target.value)}
                placeholder="Search item name or invoice # (e.g. Toor Dal, Rice)..."
                className="h-10 bg-white pl-9 text-sm"
              />
            </div>

            {filteredBills.length === 0 ? (
              <Card className="border-slate-200 bg-white">
                <CardContent className="p-6 text-center text-sm text-slate-500">
                  No matching purchase bills found.
                </CardContent>
              </Card>
            ) : (
              filteredBills.map((bill) => {
                const isOpen = expandedBillId === bill.id;
                const creditNum = Number(bill.creditAmount);
                return (
                  <Card key={bill.id} className="overflow-hidden border-slate-200 bg-white shadow-xs">
                    <button
                      type="button"
                      onClick={() => setExpandedBillId(isOpen ? null : bill.id)}
                      className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-[#F4F7FA]/60"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#172B4D]">
                            {bill.invoiceNumber || "Cash Memo"}
                          </span>
                          {bill.status === "CANCELLED" ? (
                            <Badge variant="destructive" className="text-[10px]">
                              CANCELLED
                            </Badge>
                          ) : creditNum > 0 ? (
                            <Badge className="bg-amber-100 text-[10px] text-amber-800 hover:bg-amber-100">
                              Udhaar +₹{bill.creditAmount}
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-100 text-[10px] text-emerald-800 hover:bg-emerald-100">
                              Paid
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {new Date(bill.saleDate).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}{" "}
                          · {bill.items.length} item(s)
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-base font-extrabold tabular-nums text-[#172B4D]">
                          <MoneyDisplay amount={bill.grandTotal} />
                        </span>
                        {isOpen ? (
                          <ChevronUp className="h-4 w-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {isOpen ? (
                      <div className="border-t border-slate-100 bg-[#F4F7FA]/70 px-4 py-3 space-y-3">
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            <span>Items Purchased</span>
                            <span>Amount</span>
                          </div>
                          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                            {bill.items.map((it) => (
                              <div
                                key={it.id}
                                className="flex items-start justify-between gap-2 px-3 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#172B4D]">
                                    {it.productName}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {Number(it.unitQty)} {it.unitSymbol} × ₹{it.unitPrice}
                                    {Number(it.discountAmount) > 0
                                      ? ` (Disc ₹${it.discountAmount})`
                                      : ""}
                                  </div>
                                </div>
                                <span className="shrink-0 font-bold tabular-nums text-[#172B4D]">
                                  ₹{it.lineTotal}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                          <div className="space-y-0.5">
                            <div>
                              Paid at counter: <strong>₹{bill.paidAmount}</strong>
                              {bill.payments.length > 0
                                ? ` (${bill.payments.map((p) => p.paymentMethod).join(" + ")})`
                                : ""}
                            </div>
                            {Number(bill.discountAmount) > 0 ? (
                              <div>Bill discount: ₹{bill.discountAmount}</div>
                            ) : null}
                            {bill.voidReason ? (
                              <div className="text-rose-700">Reason: {bill.voidReason}</div>
                            ) : null}
                          </div>

                          <Button asChild size="sm" variant="outline" className="h-8 bg-white text-xs">
                            <a href={bill.pdfUrl} download>
                              <Download className="mr-1.5 h-3.5 w-3.5 text-[#16B8A6]" />
                              PDF Receipt
                            </a>
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </Card>
                );
              })
            )}
          </div>
        ) : null}

        {/* Tab 2: Khata Udhaar Ledger */}
        {activeTab === "LEDGER" ? (
          <div className="space-y-2.5">
            {ledgerEntries.length === 0 ? (
              <Card className="border-slate-200 bg-white">
                <CardContent className="p-6 text-center text-sm text-slate-500">
                  No Udhaar credit entries yet.
                </CardContent>
              </Card>
            ) : (
              ledgerEntries.map((entry) => (
                <Card key={entry.id} className="border-slate-200 bg-white shadow-xs">
                  <CardContent className="flex items-start justify-between gap-3 p-3.5">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#172B4D]">
                        {entry.entryType === "CREDIT_SALE_DEBIT"
                          ? "Udhaar Added (Bill)"
                          : entry.entryType === "PAYMENT_CREDIT"
                            ? "Payment Received"
                            : entry.entryType === "SALES_RETURN_CREDIT"
                              ? "Item Return Credit"
                              : entry.entryType}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">{entry.notes || "—"}</p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        {new Date(entry.entryDate).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div
                        className={`text-sm font-extrabold ${
                          entry.isDebit ? "text-amber-700" : "text-emerald-700"
                        }`}
                      >
                        {entry.isDebit ? `+₹${entry.debitAmount}` : `-₹${entry.creditAmount}`}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        Bal: ₹{entry.balanceAfter}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        ) : null}

        {/* Tab 3: Payment Receipts */}
        {activeTab === "PAYMENTS" ? (
          <div className="space-y-2.5">
            {payments.length === 0 ? (
              <Card className="border-slate-200 bg-white">
                <CardContent className="p-6 text-center text-sm text-slate-500">
                  No Udhaar repayments recorded yet.
                </CardContent>
              </Card>
            ) : (
              payments.map((pay) => (
                <Card key={pay.id} className="border-slate-200 bg-white shadow-xs">
                  <CardContent className="flex items-start justify-between gap-3 p-3.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        <span className="font-mono text-xs font-bold text-[#172B4D]">
                          {pay.receiptNumber}
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          {pay.paymentMethod}
                        </Badge>
                        {pay.status === "REVERSED" ? (
                          <Badge variant="destructive" className="text-[10px]">
                            REVERSED
                          </Badge>
                        ) : null}
                      </div>
                      {pay.notes || pay.referenceNumber ? (
                        <p className="mt-1 text-xs text-slate-600">
                          {[pay.referenceNumber ? `Ref: ${pay.referenceNumber}` : null, pay.notes]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {new Date(pay.receivedDate).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                    <div className="shrink-0 text-right text-base font-extrabold text-emerald-700 tabular-nums">
                      -₹{pay.amount}
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}
