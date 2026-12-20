"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  IndianRupee,
  Link2,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { CollectUdhaarDialog } from "@/components/customers/collect-udhaar-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";
import type { AgeingBucketsResult } from "@/modules/customers/ageing";

interface LedgerEntryRow {
  id: string;
  entryType: string;
  referenceType: string;
  referenceId: string;
  debitAmount: string;
  creditAmount: string;
  balanceAfter: string;
  entryDate: string;
  notes: string | null;
  actorName: string;
  paymentStatus?: "POSTED" | "REVERSED" | null;
}

interface CustomerDetailViewProps {
  customer: {
    id: string;
    name: string;
    phone: string | null;
    address: string | null;
    gstin: string | null;
    creditLimit: string | null;
    paymentTermsDays: number;
    currentBalance: string;
    notes: string | null;
    passbookToken: string;
    passbookEnabled: boolean;
    isActive: boolean;
    ageing: AgeingBucketsResult;
    reminderText: string;
    recentCreditSales: Array<{
      id: string;
      invoiceNumber: string | null;
      creditAmount: string;
    }>;
  };
  initialLedger: LedgerEntryRow[];
  canUndoPayment?: boolean;
}

function EditCustomerForm({
  customer,
  onCancel,
  onSaved,
}: {
  customer: CustomerDetailViewProps["customer"];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = React.useState(customer.name);
  const [phone, setPhone] = React.useState(customer.phone ?? "");
  const [address, setAddress] = React.useState(customer.address ?? "");
  const [creditLimit, setCreditLimit] = React.useState(customer.creditLimit ?? "");
  const [termsDays, setTermsDays] = React.useState(String(customer.paymentTermsDays));
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/v1/customers/${customer.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || null,
          address: address.trim() || null,
          gstin: customer.gstin,
          creditLimit: creditLimit.trim() || null,
          paymentTermsDays: Number(termsDays || 15),
          notes: customer.notes,
          isActive: customer.isActive,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Update failed");
        setSaving(false);
        return;
      }
      toast({ title: "Customer updated", description: "Changes saved and audited." });
      onSaved();
    } catch {
      setErrorMsg("Network error updating customer");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {errorMsg ? (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Name *</label>
        <Input value={name} onChange={(e) => setName(e.target.value)} required />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Phone</label>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Terms (Days)</label>
          <Input
            type="number"
            min="0"
            max="365"
            value={termsDays}
            onChange={(e) => setTermsDays(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">
          Credit Limit ₹ (Leave blank for Unlimited)
        </label>
        <Input
          type="number"
          step="0.01"
          min="0"
          value={creditLimit}
          onChange={(e) => setCreditLimit(e.target.value)}
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Address</label>
        <Input value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>

      <DialogFooter className="pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={saving}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          {saving ? "Saving..." : "Save Changes"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CustomerLedgerView({
  customer,
  initialLedger,
  canUndoPayment = false,
}: CustomerDetailViewProps) {
  const { t } = useLocale();
  const { toast } = useToast();
  const router = useRouter();

  const [ledger, setLedger] = React.useState(initialLedger);
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [collectOpen, setCollectOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [waOpen, setWaOpen] = React.useState(false);
  const [waDialogType, setWaDialogType] = React.useState<
    "UDHAAR_REMINDER" | "PASSBOOK_LINK" | "PAYMENT_RECEIPT"
  >("UDHAAR_REMINDER");
  const [waPaymentId, setWaPaymentId] = React.useState<string | undefined>(undefined);
  const [waPhone, setWaPhone] = React.useState(customer.phone ?? "");
  const [waSending, setWaSending] = React.useState(false);
  const [waOutbox, setWaOutbox] = React.useState<{
    waMeUrl: string;
    status: string;
    messageBody: string;
  } | null>(null);
  const [undoTarget, setUndoTarget] = React.useState<LedgerEntryRow | null>(null);
  const [undoReason, setUndoReason] = React.useState("Accidental payment entry");
  const [undoSaving, setUndoSaving] = React.useState(false);
  const [passbookToken, setPassbookToken] = React.useState(customer.passbookToken);
  const [passbookEnabled, setPassbookEnabled] = React.useState(customer.passbookEnabled);
  const [passbookBusy, setPassbookBusy] = React.useState(false);

  const relativePassbookPath = `/khata/${passbookToken}`;
  const fullPassbookUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}${relativePassbookPath}`
      : relativePassbookPath;

  const handleCopyPassbookLink = async () => {
    try {
      await navigator.clipboard.writeText(fullPassbookUrl);
      toast({
        title: "Customer passbook link copied",
        description: "Send this link to the customer so they can view all itemized bills & Khata.",
      });
    } catch {
      toast({
        title: "Passbook Link",
        description: fullPassbookUrl,
      });
    }
  };

  const handlePassbookAction = async (action: "REGENERATE" | "ENABLE" | "DISABLE") => {
    setPassbookBusy(true);
    try {
      const res = await fetch(`/api/v1/customers/${customer.id}/passbook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Could not update passbook link",
          description: json?.error?.message || "Please try again.",
          variant: "destructive",
        });
        return;
      }
      setPassbookToken(json.data.passbookToken);
      setPassbookEnabled(json.data.passbookEnabled);
      toast({
        title:
          action === "REGENERATE"
            ? "New passbook link generated"
            : json.data.passbookEnabled
              ? "Passbook link enabled"
              : "Passbook link disabled",
      });
    } finally {
      setPassbookBusy(false);
    }
  };

  const handleOpenWhatsAppWithType = async (params: {
    messageType: "UDHAAR_REMINDER" | "PASSBOOK_LINK" | "PAYMENT_RECEIPT";
    paymentId?: string;
  }) => {
    setWaDialogType(params.messageType);
    setWaPaymentId(params.paymentId);
    if (!customer.phone) {
      setWaOutbox(null);
      setWaOpen(true);
      return;
    }
    setWaSending(true);
    try {
      const res = await fetch("/api/v1/whatsapp/outbox", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          messageType: params.messageType,
          customerId: customer.id,
          ...(params.paymentId ? { paymentId: params.paymentId } : {}),
          recipientPhone: customer.phone,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "WhatsApp share failed",
          description: json?.error?.message || "Check customer phone number",
          variant: "destructive",
        });
        return;
      }
      setWaOutbox({
        waMeUrl: json.data.waMeUrl,
        status: json.data.status,
        messageBody: json.data.messageBody,
      });
      setWaOpen(true);
    } finally {
      setWaSending(false);
    }
  };

  const handleUndoPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!undoTarget) return;
    setUndoSaving(true);
    try {
      const res = await fetch(
        `/api/v1/customers/${customer.id}/payments/${undoTarget.referenceId}/void`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `undo-pay-${undoTarget.referenceId}`,
          },
          body: JSON.stringify({
            reason: undoReason.trim() || "Accidental payment entry",
          }),
        },
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Could not undo payment",
          description: json?.error?.message || "Please try again.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "Payment undone",
        description: `₹${json.data.amount} added back to ${customer.name}'s Udhaar.`,
      });
      setUndoTarget(null);
      setUndoReason("Accidental payment entry");
      await fetchFilteredLedger();
      router.refresh();
    } finally {
      setUndoSaving(false);
    }
  };

  const handleWhatsAppReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaSending(true);
    try {
      const res = await fetch("/api/v1/whatsapp/outbox", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          messageType: waDialogType,
          customerId: customer.id,
          ...(waPaymentId ? { paymentId: waPaymentId } : {}),
          recipientPhone: waPhone.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Failed to prepare WhatsApp reminder",
          description: json?.error?.message || "Enter a valid mobile number",
          variant: "destructive",
        });
        return;
      }
      setWaOutbox({
        waMeUrl: json.data.waMeUrl,
        status: json.data.status,
        messageBody: json.data.messageBody,
      });
      toast({
        title: "Reminder logged in WhatsApp Outbox",
        description:
          json.data.status === "SENT_API"
            ? "Dispatched via configured WhatsApp API."
            : "Click Open WhatsApp Chat to send.",
      });
    } finally {
      setWaSending(false);
    }
  };

  const fetchFilteredLedger = async (nextFrom = fromDate, nextTo = toDate) => {
    const params = new URLSearchParams({ pageSize: "100" });
    if (nextFrom) params.set("fromDate", nextFrom);
    if (nextTo) params.set("toDate", nextTo);

    const res = await fetch(`/api/v1/customers/${customer.id}/ledger?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (json.ok && Array.isArray(json.data)) {
      setLedger(json.data);
    }
  };

  const handleCopyReminder = async () => {
    try {
      await navigator.clipboard.writeText(customer.reminderText);
      toast({
        title: "Reminder copied",
        description: "Paste directly into WhatsApp or SMS.",
      });
    } catch {
      toast({
        title: "Copy Reminder",
        description: customer.reminderText,
      });
    }
  };

  const hasBalance = Number(customer.currentBalance) > 0;
  const limitNum = customer.creditLimit !== null ? Number(customer.creditLimit) : null;
  const balNum = Number(customer.currentBalance);
  const pctUsed =
    limitNum && limitNum > 0 ? Math.min(100, Math.round((balNum / limitNum) * 100)) : 0;

  const csvUrl = `/api/v1/customers/${customer.id}/ledger?format=csv${
    fromDate ? `&fromDate=${encodeURIComponent(fromDate)}` : ""
  }${toDate ? `&toDate=${encodeURIComponent(toDate)}` : ""}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
            <Link href="/customers">
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              All Customers
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-primary">{customer.name}</h1>
            {customer.ageing.isOverdue ? (
              <Badge variant="destructive">
                Overdue ₹{customer.ageing.overdueTotal}
              </Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {[customer.phone, customer.address, `${customer.paymentTermsDays}d credit terms`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setEditOpen(true)}>
            <Edit3 className="mr-1.5 h-4 w-4" />
            {t.customers.editProfile}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyReminder()}>
            <Copy className="mr-1.5 h-4 w-4" />
            {t.customers.copyReminder}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setWaDialogType("UDHAAR_REMINDER");
              setWaPaymentId(undefined);
              setWaOutbox(null);
              setWaOpen(true);
            }}
            className="border-[#16B8A6]/40 text-navy"
          >
            <MessageCircle className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
            WhatsApp Reminder
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href={csvUrl}>
              <Download className="mr-1.5 h-4 w-4" />
              {t.customers.exportCsv}
            </a>
          </Button>
          {hasBalance ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setCollectOpen(true)}
              className="bg-accent text-accent-foreground hover:bg-accent/90"
            >
              <IndianRupee className="mr-1.5 h-4 w-4" />
              {t.customers.collectUdhaar}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Balance + Credit Meter + Ageing Strip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-muted-foreground">Current Udhaar</span>
              <span
                className={`text-2xl font-bold tabular-nums ${
                  hasBalance ? "text-amber-700" : "text-emerald-700"
                }`}
              >
                <MoneyDisplay amount={customer.currentBalance} />
              </span>
            </div>

            {limitNum !== null ? (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Credit Limit Usage</span>
                  <span>
                    {pctUsed}% of ₹{customer.creditLimit}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full ${pctUsed >= 90 ? "bg-destructive" : "bg-accent"}`}
                    style={{ width: `${pctUsed}%` }}
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Credit Limit: Unlimited</p>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-8">
          <CardContent className="p-4">
            <p className="mb-3 text-xs font-semibold text-primary">{t.customers.ageingTitle}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div>
                <p className="text-[11px] text-muted-foreground">Not Yet Due</p>
                <p className="text-sm font-semibold tabular-nums text-primary">
                  ₹{customer.ageing.notYetDue}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">0–7 Days</p>
                <p className="text-sm font-semibold tabular-nums text-primary">
                  ₹{customer.ageing.bucket0to7}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">8–30 Days</p>
                <p className="text-sm font-semibold tabular-nums text-amber-700">
                  ₹{customer.ageing.bucket8to30}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">31–60 Days</p>
                <p className="text-sm font-semibold tabular-nums text-destructive">
                  ₹{customer.ageing.bucket31to60}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">60+ Days</p>
                <p className="text-sm font-semibold tabular-nums text-destructive">
                  ₹{customer.ageing.bucketOver60}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Customer Digital Passbook & Self-Service Link Card */}
      <Card className="border-[#16B8A6]/40 bg-white">
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link2 className="h-4 w-4 shrink-0 text-[#16B8A6]" />
              <h2 className="text-sm font-bold text-[#172B4D]">
                Customer Digital Passbook (Bills &amp; Khata History)
              </h2>
              <Badge
                className={
                  passbookEnabled
                    ? "bg-emerald-100 text-[10px] text-emerald-800 hover:bg-emerald-100"
                    : "bg-slate-200 text-[10px] text-slate-700 hover:bg-slate-200"
                }
              >
                {passbookEnabled ? "Active" : "Disabled"}
              </Badge>
              {customer.phone ? (
                <Badge variant="outline" className="text-[10px]">
                  <ShieldCheck className="mr-1 h-3 w-3 text-[#16B8A6]" />
                  Last-4 Phone Lock
                </Badge>
              ) : null}
            </div>
            <p className="truncate font-mono text-xs text-slate-500">{relativePassbookPath}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!passbookEnabled}
              onClick={() => void handleCopyPassbookLink()}
            >
              <Copy className="mr-1.5 h-3.5 w-3.5" />
              Copy Link
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!passbookEnabled || waSending}
              onClick={() => void handleOpenWhatsAppWithType({ messageType: "PASSBOOK_LINK" })}
              className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
            >
              <MessageCircle className="mr-1.5 h-3.5 w-3.5" />
              Send Passbook
            </Button>
            {passbookEnabled ? (
              <Button asChild type="button" size="sm" variant="outline">
                <Link href={relativePassbookPath} target="_blank">
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  Preview
                </Link>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={passbookBusy}
              onClick={() => void handlePassbookAction("REGENERATE")}
              title="Revoke old link and create a new secret link"
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Reset Link
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={passbookBusy}
              onClick={() =>
                void handlePassbookAction(passbookEnabled ? "DISABLE" : "ENABLE")
              }
              className="text-xs text-slate-600"
            >
              {passbookEnabled ? "Disable" : "Enable"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Passbook Ledger */}
      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-sm font-semibold text-primary">{t.customers.ledgerTitle}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  void fetchFilteredLedger(e.target.value, toDate);
                }}
                className="h-9 w-40"
              />
              <span className="text-xs text-muted-foreground">to</span>
              <Input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  void fetchFilteredLedger(fromDate, e.target.value);
                }}
                className="h-9 w-40"
              />
            </div>
          </div>

          {ledger.length === 0 ? (
            <EmptyState
              icon={IndianRupee}
              title={t.common.noData}
              description="Credit sales, repayments, and return credits appear here chronologically."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Particulars</TableHead>
                    <TableHead className="text-right">Debit (+ Due)</TableHead>
                    <TableHead className="text-right">Credit (- Paid)</TableHead>
                    <TableHead className="text-right">Running Balance</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {new Date(r.entryDate).toLocaleDateString("en-IN")}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Badge
                            variant="outline"
                            className={
                              r.entryType === "PAYMENT_REVERSAL_DEBIT"
                                ? "border-amber-300 bg-amber-50 text-xs text-amber-800"
                                : "text-xs"
                            }
                          >
                            {r.entryType}
                          </Badge>
                          {r.paymentStatus === "REVERSED" ? (
                            <Badge variant="outline" className="border-red-200 bg-red-50 text-[10px] text-red-700">
                              Reversed
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {r.notes || r.referenceType}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-amber-700">
                        {Number(r.debitAmount) > 0 ? <MoneyDisplay amount={r.debitAmount} /> : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700">
                        {Number(r.creditAmount) > 0 ? <MoneyDisplay amount={r.creditAmount} /> : "—"}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-primary">
                        <MoneyDisplay amount={r.balanceAfter} />
                      </TableCell>
                      <TableCell className="text-right">
                        {r.entryType === "PAYMENT_CREDIT" &&
                        r.referenceType === "PAYMENT" &&
                        r.paymentStatus === "POSTED" ? (
                          <div className="flex justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={waSending}
                              className="h-7 gap-1 border-[#16B8A6]/40 text-xs text-navy"
                              onClick={() =>
                                void handleOpenWhatsAppWithType({
                                  messageType: "PAYMENT_RECEIPT",
                                  paymentId: r.referenceId,
                                })
                              }
                            >
                              <MessageCircle className="h-3 w-3 text-[#16B8A6]" />
                              Receipt
                            </Button>
                            {canUndoPayment ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 gap-1 border-red-200 text-xs text-red-700 hover:bg-red-50 hover:text-red-800"
                                onClick={() => {
                                  setUndoTarget(r);
                                  setUndoReason("Accidental payment entry");
                                }}
                              >
                                <RotateCcw className="h-3 w-3" />
                                Undo
                              </Button>
                            ) : null}
                          </div>
                        ) : r.entryType === "PAYMENT_CREDIT" && r.paymentStatus === "REVERSED" ? (
                          <span className="text-xs text-muted-foreground">Reversed</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <CollectUdhaarDialog
        open={collectOpen}
        onOpenChange={setCollectOpen}
        customer={customer}
        openCreditSales={customer.recentCreditSales}
        onSuccess={() => {
          router.refresh();
          void fetchFilteredLedger();
        }}
      />

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">{t.customers.editProfile}</DialogTitle>
            <DialogDescription>
              Updates to credit limit are recorded automatically in AuditLog.
            </DialogDescription>
          </DialogHeader>
          {editOpen ? (
            <EditCustomerForm
              customer={customer}
              onCancel={() => setEditOpen(false)}
              onSaved={() => {
                setEditOpen(false);
                router.refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={waOpen} onOpenChange={setWaOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader className="pr-6">
            <DialogTitle className="text-primary">
              {waDialogType === "PASSBOOK_LINK"
                ? "Send Digital Khata Passbook"
                : waDialogType === "PAYMENT_RECEIPT"
                  ? "Send WhatsApp Payment Receipt"
                  : "Send WhatsApp Udhaar Reminder"}
            </DialogTitle>
            <DialogDescription>
              {waDialogType === "PASSBOOK_LINK"
                ? "Shares the customer's private Khata & itemized bill link on WhatsApp."
                : waDialogType === "PAYMENT_RECEIPT"
                  ? "Shares payment confirmation and updated Khata balance on WhatsApp."
                  : "Prepares a polite Hindi/English payment reminder and Khata link."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleWhatsAppReminder} className="min-w-0 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-primary">Customer Mobile</label>
              <Input
                value={waPhone}
                onChange={(e) => setWaPhone(e.target.value)}
                placeholder="9876543210"
                required
              />
            </div>
            {waOutbox ? (
              <div className="min-w-0 space-y-2 rounded-md border border-[#16B8A6]/40 bg-[#F4F7FA] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-navy">WhatsApp Status:</span>
                  <Badge variant="outline">
                    {waOutbox.status === "SENT_API"
                      ? "Sent Automatically"
                      : waOutbox.status === "FAILED"
                        ? "Failed"
                        : "Ready to Send"}
                  </Badge>
                </div>
                <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-all rounded border border-border/60 bg-white p-2.5 text-xs leading-relaxed text-slate-700">
                  {waOutbox.messageBody}
                </pre>
                <a
                  href={waOutbox.waMeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center rounded-md bg-[#16B8A6] px-3 py-2.5 font-semibold text-white hover:bg-[#13a090]"
                >
                  Open WhatsApp Chat
                </a>
              </div>
            ) : null}
            <DialogFooter className="gap-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={() => setWaOpen(false)}>
                Close
              </Button>
              <Button
                type="submit"
                disabled={waSending}
                className="bg-[#172B4D] text-white hover:bg-[#10203b]"
              >
                {waSending
                  ? "Preparing..."
                  : waOutbox
                    ? "Refresh / Send Again"
                    : "Prepare & Log"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(undoTarget)}
        onOpenChange={(open) => {
          if (!open) setUndoTarget(null);
        }}
      >
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">Undo Payment</DialogTitle>
            <DialogDescription>
              This reverses the ₹{undoTarget?.creditAmount} payment in Galla and adds the due
              balance back to {customer.name}&apos;s Udhaar without deleting any records.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUndoPayment} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-primary">Reason</label>
              <Input
                value={undoReason}
                onChange={(e) => setUndoReason(e.target.value)}
                placeholder="e.g., Accidental payment entry"
                minLength={2}
                maxLength={300}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setUndoTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={undoSaving} variant="destructive">
                {undoSaving ? "Undoing..." : "Confirm Undo Payment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
