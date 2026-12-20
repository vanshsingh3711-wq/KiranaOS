"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";

function CollectUdhaarForm({
  customerId,
  customerName,
  currentBalance,
  openCreditSales,
  onCancel,
  onSuccess,
}: {
  customerId: string;
  customerName: string;
  currentBalance: string;
  openCreditSales?: Array<{
    id: string;
    invoiceNumber: string | null;
    creditAmount: string;
  }>;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [saleId, setSaleId] = React.useState("");
  const [amount, setAmount] = React.useState(
    Number(currentBalance) > 0 ? currentBalance : "",
  );
  const [paymentMethod, setPaymentMethod] = React.useState<
    "CASH" | "UPI" | "CARD" | "BANK_TRANSFER"
  >("CASH");
  const [referenceNumber, setReferenceNumber] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/v1/customers/${customerId}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          saleId: saleId || null,
          amount,
          paymentMethod,
          referenceNumber: referenceNumber.trim() || null,
          notes: notes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to record repayment");
        setSubmitting(false);
        return;
      }

      toast({
        title: "Udhaar collected",
        description: `${json.data.receiptNumber} — ₹${json.data.amount} (${customerName})`,
      });
      onSuccess();
    } catch {
      setErrorMsg("Network error saving payment");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {errorMsg ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <div className="rounded bg-muted/60 px-3 py-2 text-xs text-primary">
        Customer: <strong>{customerName}</strong> · Current Due: <strong>₹{currentBalance}</strong>
      </div>

      {openCreditSales && openCreditSales.length > 0 ? (
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Reference Bill (Optional)</label>
          <select
            value={saleId}
            onChange={(e) => setSaleId(e.target.value)}
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
          >
            <option value="">General Account Collection</option>
            {openCreditSales.map((s) => (
              <option key={s.id} value={s.id}>
                {s.invoiceNumber || "Bill"} (Udhaar ₹{s.creditAmount})
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Amount Received (₹) *</label>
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
          <label className="text-xs font-medium text-primary">Payment Mode *</label>
          <select
            value={paymentMethod}
            onChange={(e) =>
              setPaymentMethod(e.target.value as "CASH" | "UPI" | "CARD" | "BANK_TRANSFER")
            }
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
          >
            <option value="CASH">Cash Drawer</option>
            <option value="UPI">UPI</option>
            <option value="CARD">Card</option>
            <option value="BANK_TRANSFER">Bank Transfer</option>
          </select>
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">UTR / Reference No.</label>
        <Input
          value={referenceNumber}
          onChange={(e) => setReferenceNumber(e.target.value)}
          placeholder="Optional UPI UTR"
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Notes</label>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Monthly Khata settlement"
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
          {submitting ? "Recording..." : "Save Receipt"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CollectUdhaarDialog({
  open,
  onOpenChange,
  customer,
  openCreditSales,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customer: { id: string; name: string; currentBalance: string } | null;
  openCreditSales?: Array<{
    id: string;
    invoiceNumber: string | null;
    creditAmount: string;
  }>;
  onSuccess: () => void;
}) {
  const { t } = useLocale();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md bg-card">
        <DialogHeader>
          <DialogTitle className="text-primary">{t.customers.collectUdhaar}</DialogTitle>
          <DialogDescription>
            Reduces customer receivable balance and records Cashbook receipt without double-counting revenue.
          </DialogDescription>
        </DialogHeader>
        {open && customer ? (
          <CollectUdhaarForm
            key={customer.id}
            customerId={customer.id}
            customerName={customer.name}
            currentBalance={customer.currentBalance}
            openCreditSales={openCreditSales}
            onCancel={() => onOpenChange(false)}
            onSuccess={() => {
              onOpenChange(false);
              onSuccess();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
