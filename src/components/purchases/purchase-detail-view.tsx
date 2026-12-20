"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, RotateCcw } from "lucide-react";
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

interface PurchaseItemDetail {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  baseUnit: { id: string; symbol: string };
  unitId: string;
  unitSymbol: string;
  unitQty: string;
  baseQty: string;
  returnedBaseQty: string;
  remainingReturnableBaseQty: string;
  unitPrice: string;
  taxableAmount: string;
  taxAmount: string;
  lineTotal: string;
  effectiveBaseUnitCost: string;
  batchNumber: string | null;
  expiryDate: string | null;
}

interface PurchaseDetailProps {
  purchase: {
    id: string;
    purchaseNumber: string;
    supplier: { id: string; name: string; phone: string | null; gstin: string | null };
    purchaseOrder: { id: string; poNumber: string } | null;
    supplierInvoiceNo: string | null;
    invoiceDate: string;
    dueDate: string | null;
    subtotalAmount: string;
    discountAmount: string;
    taxAmount: string;
    freightCharges: string;
    grandTotal: string;
    paidAmount: string;
    balanceDue: string;
    status: string;
    notes: string | null;
    createdByName: string;
    items: PurchaseItemDetail[];
    returns: Array<{
      id: string;
      returnNumber: string;
      returnDate: string;
      totalAmount: string;
      settlementMode: string;
      reason: string;
    }>;
    payments: Array<{
      id: string;
      paymentNumber: string;
      amount: string;
      paymentMethod: string;
      paymentDate: string;
    }>;
  };
}

function PurchaseReturnForm({
  purchaseId,
  items,
  hasPayableBalance,
  onCancel,
  onSuccess,
}: {
  purchaseId: string;
  items: PurchaseItemDetail[];
  hasPayableBalance: boolean;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const returnableItems = items.filter((it) => Number(it.remainingReturnableBaseQty) > 0);
  const [purchaseItemId, setPurchaseItemId] = React.useState(returnableItems[0]?.id ?? "");
  const [qty, setQty] = React.useState("1");
  const [settlementMode, setSettlementMode] = React.useState<
    "REDUCE_PAYABLE" | "CASH_REFUND" | "BANK_REFUND"
  >(hasPayableBalance ? "REDUCE_PAYABLE" : "CASH_REFUND");
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const selected = returnableItems.find((it) => it.id === purchaseItemId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/v1/purchase-returns", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          purchaseId,
          settlementMode,
          reason: reason.trim(),
          items: [
            {
              purchaseItemId: selected.id,
              unitId: selected.baseUnit.id,
              qty,
            },
          ],
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to post purchase return");
        setSubmitting(false);
        return;
      }

      toast({
        title: "Purchase return posted",
        description: `${json.data.returnNumber} — ₹${json.data.totalAmount}`,
      });
      onSuccess();
    } catch {
      setErrorMsg("Network error posting purchase return");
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
        <label className="text-xs font-medium text-primary">Line Item *</label>
        <select
          value={purchaseItemId}
          onChange={(e) => setPurchaseItemId(e.target.value)}
          className="flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
        >
          {returnableItems.map((it) => (
            <option key={it.id} value={it.id}>
              {it.productName} (Max {it.remainingReturnableBaseQty} {it.baseUnit.symbol})
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">
            Return Qty ({selected?.baseUnit.symbol ?? "base"}) *
          </label>
          <Input
            type="number"
            step="0.001"
            min="0.001"
            max={selected?.remainingReturnableBaseQty}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            required
          />
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Settlement Mode *</label>
          <select
            value={settlementMode}
            onChange={(e) =>
              setSettlementMode(
                e.target.value as "REDUCE_PAYABLE" | "CASH_REFUND" | "BANK_REFUND",
              )
            }
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
          >
            <option value="REDUCE_PAYABLE">Reduce Supplier Payable</option>
            <option value="CASH_REFUND">Cash Refund Received</option>
            <option value="BANK_REFUND">Bank / UPI Refund Received</option>
          </select>
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Return Reason *</label>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Damaged in transit / Short expiry"
          minLength={3}
          required
        />
      </div>

      <DialogFooter className="pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={submitting || !selected}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          {submitting ? "Processing..." : "Post Debit Note"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function PurchaseDetailView({ purchase }: PurchaseDetailProps) {
  const { t } = useLocale();
  const router = useRouter();
  const [returnOpen, setReturnOpen] = React.useState(false);

  const hasReturnable = purchase.items.some((it) => Number(it.remainingReturnableBaseQty) > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
            <Link href="/purchases">
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              All Purchases
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-2xl font-bold text-primary">
              {purchase.purchaseNumber}
            </h1>
            <Badge variant="outline">{purchase.status}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Supplier:{" "}
            <Link
              href={`/suppliers/${purchase.supplier.id}`}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {purchase.supplier.name}
            </Link>
            {purchase.supplierInvoiceNo ? ` · Inv #${purchase.supplierInvoiceNo}` : ""}
            {purchase.purchaseOrder ? ` · PO #${purchase.purchaseOrder.poNumber}` : ""}
          </p>
        </div>

        {hasReturnable && purchase.status !== "VOIDED" ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => setReturnOpen(true)}
          >
            <RotateCcw className="mr-1.5 h-4 w-4" />
            {t.purchases.returnItemsBtn}
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">{t.purchases.grandTotal}</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-primary">
              <MoneyDisplay amount={purchase.grandTotal} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">{t.purchases.paidAmount}</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-emerald-700">
              <MoneyDisplay amount={purchase.paidAmount} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">{t.purchases.balanceDue}</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-amber-700">
              <MoneyDisplay amount={purchase.balanceDue} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Freight / GST</p>
            <p className="mt-1 text-sm font-medium tabular-nums text-primary">
              Freight <MoneyDisplay amount={purchase.freightCharges} /> · Tax{" "}
              <MoneyDisplay amount={purchase.taxAmount} />
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Billed Qty</TableHead>
                  <TableHead className="text-right">Returned (Base)</TableHead>
                  <TableHead className="text-right">Unit Rate</TableHead>
                  <TableHead className="text-right">GST</TableHead>
                  <TableHead className="text-right">Eff. Base Cost</TableHead>
                  <TableHead className="text-right">Line Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {purchase.items.map((it) => (
                  <TableRow key={it.id}>
                    <TableCell>
                      <div className="font-medium text-primary">{it.productName}</div>
                      <div className="text-xs text-muted-foreground">
                        {it.sku}
                        {it.batchNumber ? ` · Batch ${it.batchNumber}` : ""}
                        {it.expiryDate ? ` · Exp ${it.expiryDate}` : ""}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {it.unitQty} {it.unitSymbol} ({it.baseQty} {it.baseUnit.symbol})
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {it.returnedBaseQty} {it.baseUnit.symbol}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <MoneyDisplay amount={it.unitPrice} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <MoneyDisplay amount={it.taxAmount} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      ₹{it.effectiveBaseUnitCost}/{it.baseUnit.symbol}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      <MoneyDisplay amount={it.lineTotal} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {purchase.returns.length > 0 ? (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-semibold text-primary">Debit Notes / Purchase Returns</h2>
            {purchase.returns.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between rounded-md border border-border px-3 py-2 text-sm"
              >
                <div>
                  <span className="font-mono font-semibold text-primary">{r.returnNumber}</span> ·{" "}
                  <span className="text-muted-foreground">{r.reason}</span>
                </div>
                <div className="font-semibold tabular-nums text-primary">
                  <MoneyDisplay amount={r.totalAmount} /> ({r.settlementMode})
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Dialog open={returnOpen} onOpenChange={setReturnOpen}>
        <DialogContent className="max-w-lg bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">{t.purchases.returnItemsBtn}</DialogTitle>
            <DialogDescription>
              Reverses stock (`PURCHASE_RETURN`) and settles via payable debit or refund.
            </DialogDescription>
          </DialogHeader>
          {returnOpen ? (
            <PurchaseReturnForm
              purchaseId={purchase.id}
              items={purchase.items}
              hasPayableBalance={Number(purchase.balanceDue) > 0}
              onCancel={() => setReturnOpen(false)}
              onSuccess={() => {
                setReturnOpen(false);
                router.refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
