"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, IndianRupee } from "lucide-react";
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

interface OpenInvoice {
  id: string;
  purchaseNumber: string;
  supplierInvoiceNo: string | null;
  invoiceDate: string;
  dueDate: string | null;
  grandTotal: string;
  paidAmount: string;
  balanceDue: string;
  isOverdue: boolean;
}

interface LedgerRow {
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
}

interface SupplierLedgerViewProps {
  supplier: {
    id: string;
    name: string;
    contactPerson: string | null;
    phone: string | null;
    gstin: string | null;
    currentPayableBalance: string;
    overdueBalance: string;
    overdueInvoiceCount: number;
    openInvoices: OpenInvoice[];
  };
  initialLedger: LedgerRow[];
  canPay: boolean;
}

function PaySupplierForm({
  supplierId,
  maxBalance,
  openInvoices,
  onCancel,
  onSuccess,
}: {
  supplierId: string;
  maxBalance: string;
  openInvoices: OpenInvoice[];
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [purchaseId, setPurchaseId] = React.useState(openInvoices[0]?.id ?? "");
  const [amount, setAmount] = React.useState(
    openInvoices[0]?.balanceDue ?? (Number(maxBalance) > 0 ? maxBalance : ""),
  );
  const [paymentMethod, setPaymentMethod] = React.useState<
    "CASH" | "UPI" | "BANK_TRANSFER" | "CARD" | "CHEQUE"
  >("UPI");
  const [referenceNumber, setReferenceNumber] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const handleInvoiceChange = (nextPurchaseId: string) => {
    setPurchaseId(nextPurchaseId);
    const inv = openInvoices.find((o) => o.id === nextPurchaseId);
    if (inv) {
      setAmount(inv.balanceDue);
    } else if (Number(maxBalance) > 0) {
      setAmount(maxBalance);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/v1/suppliers/${supplierId}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          purchaseId: purchaseId || null,
          amount,
          paymentMethod,
          referenceNumber: referenceNumber.trim() || null,
          notes: notes.trim() || null,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Payment failed");
        setSubmitting(false);
        return;
      }

      toast({
        title: "Supplier payment recorded",
        description: `${json.data.paymentNumber} — ₹${json.data.amount}`,
      });
      onSuccess();
    } catch {
      setErrorMsg("Network error recording payment");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {errorMsg ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Apply To Bill (Optional)</label>
        <select
          value={purchaseId}
          onChange={(e) => handleInvoiceChange(e.target.value)}
          className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
        >
          <option value="">General On-Account Settlement (Max ₹{maxBalance})</option>
          {openInvoices.map((inv) => (
            <option key={inv.id} value={inv.id}>
              {inv.purchaseNumber}
              {inv.supplierInvoiceNo ? ` (${inv.supplierInvoiceNo})` : ""} — Due ₹{inv.balanceDue}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Amount (₹) *</label>
          <Input
            type="number"
            step="0.01"
            min="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Payment Method *</label>
          <select
            value={paymentMethod}
            onChange={(e) =>
              setPaymentMethod(
                e.target.value as "CASH" | "UPI" | "BANK_TRANSFER" | "CARD" | "CHEQUE",
              )
            }
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
          >
            <option value="CASH">Cash Drawer</option>
            <option value="UPI">UPI</option>
            <option value="BANK_TRANSFER">Bank / NEFT / RTGS</option>
            <option value="CARD">Card</option>
            <option value="CHEQUE">Cheque</option>
          </select>
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">UTR / Reference No.</label>
        <Input
          value={referenceNumber}
          onChange={(e) => setReferenceNumber(e.target.value)}
          placeholder="UTR12345678"
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Notes</label>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Part settlement"
        />
      </div>

      <DialogFooter className="pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={submitting}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          {submitting ? "Posting..." : "Post Payment"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function SupplierLedgerView({
  supplier,
  initialLedger,
  canPay,
}: SupplierLedgerViewProps) {
  const { t } = useLocale();
  const router = useRouter();
  const [payOpen, setPayOpen] = React.useState(false);

  const hasPayable = Number(supplier.currentPayableBalance) > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
            <Link href="/suppliers">
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              All Suppliers
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-primary">{supplier.name}</h1>
            {supplier.overdueInvoiceCount > 0 ? (
              <Badge variant="destructive">
                {supplier.overdueInvoiceCount} Overdue (₹{supplier.overdueBalance})
              </Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {[supplier.contactPerson, supplier.phone, supplier.gstin].filter(Boolean).join(" · ") ||
              "Supplier account"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Card>
            <CardContent className="px-4 py-2.5 text-right">
              <p className="text-xs text-muted-foreground">Outstanding Payable</p>
              <p
                className={`text-xl font-bold tabular-nums ${
                  hasPayable ? "text-amber-700" : "text-emerald-700"
                }`}
              >
                <MoneyDisplay amount={supplier.currentPayableBalance} />
              </p>
            </CardContent>
          </Card>

          {canPay && hasPayable ? (
            <Button
              type="button"
              onClick={() => setPayOpen(true)}
              className="bg-accent text-accent-foreground hover:bg-accent/90"
            >
              <IndianRupee className="mr-1.5 h-4 w-4" />
              {t.purchases.paySupplierBtn}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Open Unpaid Invoices */}
      {supplier.openInvoices.length > 0 ? (
        <Card>
          <CardContent className="space-y-3 p-4">
            <h2 className="text-sm font-semibold text-primary">Open Purchase Invoices</h2>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.purchases.purchaseNumber}</TableHead>
                    <TableHead>{t.purchases.supplierInvoiceNo}</TableHead>
                    <TableHead>{t.purchases.dueDate}</TableHead>
                    <TableHead className="text-right">{t.purchases.grandTotal}</TableHead>
                    <TableHead className="text-right">{t.purchases.balanceDue}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {supplier.openInvoices.map((inv) => (
                    <TableRow key={inv.id}>
                      <TableCell className="font-mono font-medium text-primary">
                        <Link href={`/purchases/${inv.id}`} className="underline-offset-4 hover:underline">
                          {inv.purchaseNumber}
                        </Link>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {inv.supplierInvoiceNo || "—"}
                      </TableCell>
                      <TableCell className="text-sm">
                        {inv.dueDate ? (
                          <span className={inv.isOverdue ? "font-semibold text-destructive" : ""}>
                            {inv.dueDate}
                          </span>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <MoneyDisplay amount={inv.grandTotal} />
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-amber-700">
                        <MoneyDisplay amount={inv.balanceDue} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Append-Only Passbook Ledger */}
      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-semibold text-primary">{t.purchases.ledgerTitle}</h2>
          {initialLedger.length === 0 ? (
            <EmptyState
              icon={IndianRupee}
              title={t.common.noData}
              description="Purchases, payments, and purchase returns appear here chronologically."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Particulars</TableHead>
                    <TableHead className="text-right">Debit (-)</TableHead>
                    <TableHead className="text-right">Credit (+)</TableHead>
                    <TableHead className="text-right">Running Payable</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {initialLedger.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {new Date(row.entryDate).toLocaleDateString("en-IN")}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">
                          {row.entryType}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {row.notes || row.referenceType}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700">
                        {Number(row.debitAmount) > 0 ? <MoneyDisplay amount={row.debitAmount} /> : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-amber-700">
                        {Number(row.creditAmount) > 0 ? <MoneyDisplay amount={row.creditAmount} /> : "—"}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-primary">
                        <MoneyDisplay amount={row.balanceAfter} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">{t.purchases.paySupplierBtn}</DialogTitle>
            <DialogDescription>
              Settles supplier payable balance and posts cashbook + double-entry journal.
            </DialogDescription>
          </DialogHeader>
          {payOpen ? (
            <PaySupplierForm
              supplierId={supplier.id}
              maxBalance={supplier.currentPayableBalance}
              openInvoices={supplier.openInvoices}
              onCancel={() => setPayOpen(false)}
              onSuccess={() => {
                setPayOpen(false);
                router.refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
