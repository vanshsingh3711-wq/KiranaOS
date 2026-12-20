"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Ban, FileText, MessageCircle, Printer, RotateCcw, Usb } from "lucide-react";
import { buildEscPosReceiptBytes } from "@/modules/printing/escpos";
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

interface SaleReceiptProps {
  sale: {
    id: string;
    invoiceNumber: string | null;
    status: string;
    saleDate: string;
    store: {
      name: string;
      address: string | null;
      phone: string | null;
      gstin: string | null;
      gstRegistrationType: string;
      receiptHeader: string | null;
      receiptFooter: string | null;
    };
    customer: { id: string; name: string; phone: string | null } | null;
    cashier: { id: string; fullName: string };
    voidReason: string | null;
    subtotalGross: string;
    discountAmount: string;
    taxableAmount: string;
    taxAmount: string;
    roundOffAmount: string;
    grandTotal: string;
    paidAmount: string;
    creditAmount: string;
    items: Array<{
      id: string;
      productName: string;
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
    }>;
    payments: Array<{
      id: string;
      paymentMethod: string;
      amount: string;
      referenceNumber: string | null;
    }>;
    returns: Array<{
      id: string;
      returnNumber: string;
      returnDate: string;
      totalRefundAmount: string;
      refundMode: string;
      reason: string;
    }>;
  };
  canVoid: boolean;
  canReturn: boolean;
}

export function SaleReceiptView({ sale, canVoid, canReturn }: SaleReceiptProps) {
  const { t } = useLocale();
  const { toast } = useToast();
  const router = useRouter();

  const [voidOpen, setVoidOpen] = React.useState(false);
  const [voidReason, setVoidReason] = React.useState("");
  const [voiding, setVoiding] = React.useState(false);
  const [voidError, setVoidError] = React.useState<string | null>(null);

  const [returnOpen, setReturnOpen] = React.useState(false);
  const returnableItems = sale.items.filter((i) => Number(i.remainingReturnableBaseQty) > 0);
  const [retItemId, setRetItemId] = React.useState(returnableItems[0]?.id ?? "");
  const [retQty, setRetQty] = React.useState("1");
  const [retMode, setRetMode] = React.useState<"CASH" | "UPI" | "REDUCE_UDHAAR" | "EXCHANGE_CREDIT">(
    Number(sale.creditAmount) > 0 && sale.customer ? "REDUCE_UDHAAR" : "CASH",
  );
  const [retReason, setRetReason] = React.useState("");
  const [returning, setReturning] = React.useState(false);
  const [retError, setRetError] = React.useState<string | null>(null);

  const [waOpen, setWaOpen] = React.useState(false);
  const [waPhone, setWaPhone] = React.useState(sale.customer?.phone ?? "");
  const [waSending, setWaSending] = React.useState(false);
  const [waResult, setWaResult] = React.useState<{
    waMeUrl: string;
    status: string;
    messageBody: string;
  } | null>(null);

  const handleDownloadEscPos = () => {
    const bytes = buildEscPosReceiptBytes({
      paperWidth: 80,
      store: sale.store,
      invoiceNumber: sale.invoiceNumber,
      saleDate: sale.saleDate,
      customerName: sale.customer?.name ?? null,
      cashierName: sale.cashier.fullName,
      items: sale.items,
      discountAmount: sale.discountAmount,
      taxableAmount: sale.taxableAmount,
      taxAmount: sale.taxAmount,
      grandTotal: sale.grandTotal,
      paidAmount: sale.paidAmount,
      creditAmount: sale.creditAmount,
      payments: sale.payments,
    });
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    const blob = new Blob([copy], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `escpos-${sale.invoiceNumber || sale.id}.bin`;
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: "ESC/POS raw file downloaded",
      description: "Send this 80mm ESC/POS binary directly to your USB/Ethernet thermal printer.",
    });
  };

  const handleWebSerialPrint = async () => {
    const nav = navigator as unknown as {
      serial?: {
        requestPort: () => Promise<{
          open: (opts: { baudRate: number }) => Promise<void>;
          writable: WritableStream<Uint8Array> | null;
          close: () => Promise<void>;
        }>;
      };
    };
    if (!nav.serial) {
      handleDownloadEscPos();
      return;
    }
    try {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 9600 });
      const writer = port.writable?.getWriter();
      if (!writer) throw new Error("Printer serial port is not writable");
      const bytes = buildEscPosReceiptBytes({
        paperWidth: 80,
        store: sale.store,
        invoiceNumber: sale.invoiceNumber,
        saleDate: sale.saleDate,
        customerName: sale.customer?.name ?? null,
        cashierName: sale.cashier.fullName,
        items: sale.items,
        discountAmount: sale.discountAmount,
        taxableAmount: sale.taxableAmount,
        taxAmount: sale.taxAmount,
        grandTotal: sale.grandTotal,
        paidAmount: sale.paidAmount,
        creditAmount: sale.creditAmount,
        payments: sale.payments,
      });
      await writer.write(bytes);
      writer.releaseLock();
      await port.close();
      toast({ title: "Sent to thermal printer", description: `${sale.invoiceNumber} printed via ESC/POS.` });
    } catch (err) {
      toast({
        title: "Thermal print unavailable",
        description: err instanceof Error ? err.message : "Could not connect to USB serial printer.",
        variant: "destructive",
      });
    }
  };

  const handleSendWhatsApp = async (e: React.FormEvent) => {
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
          messageType: "BILL_SHARE",
          saleId: sale.id,
          recipientPhone: waPhone.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "WhatsApp share failed",
          description: json?.error?.message || "Enter a valid mobile number",
          variant: "destructive",
        });
        return;
      }
      setWaResult({
        waMeUrl: json.data.waMeUrl,
        status: json.data.status,
        messageBody: json.data.messageBody,
      });
      toast({
        title: "Logged to WhatsApp Outbox",
        description:
          json.data.status === "SENT_API"
            ? "Sent via configured WhatsApp API."
            : "Click Open WhatsApp below to send via wa.me.",
      });
    } finally {
      setWaSending(false);
    }
  };

  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    setVoiding(true);
    setVoidError(null);
    try {
      const res = await fetch(`/api/v1/sales/${sale.id}/void`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ reason: voidReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setVoidError(json?.error?.message || "Failed to void bill");
        setVoiding(false);
        return;
      }
      toast({ title: "Bill voided", description: `${sale.invoiceNumber} reversed cleanly.` });
      setVoidOpen(false);
      router.refresh();
    } finally {
      setVoiding(false);
    }
  };

  const handleReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setReturning(true);
    setRetError(null);
    try {
      const res = await fetch("/api/v1/sales-returns", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          originalSaleId: sale.id,
          refundMode: retMode,
          reason: retReason.trim(),
          items: [{ saleItemId: retItemId, qty: retQty }],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setRetError(json?.error?.message || "Failed to process sales return");
        setReturning(false);
        return;
      }
      toast({
        title: "Return processed",
        description: `${json.data.returnNumber} — Refund ₹${json.data.totalRefundAmount}`,
      });
      setReturnOpen(false);
      router.refresh();
    } finally {
      setReturning(false);
    }
  };

  const isCompleted = sale.status === "COMPLETED";
  const canProcessReturnNow =
    canReturn &&
    (sale.status === "COMPLETED" || sale.status === "PARTIALLY_RETURNED") &&
    returnableItems.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
          <Link href="/sales">
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Sales History
          </Link>
        </Button>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => window.print()}>
            <Printer className="mr-1.5 h-4 w-4" />
            {t.pos.printReceipt}
          </Button>
          <Button type="button" variant="outline" onClick={() => void handleWebSerialPrint()}>
            <Usb className="mr-1.5 h-4 w-4 text-[#172B4D]" />
            Thermal (ESC/POS)
          </Button>
          <Button asChild variant="outline">
            <a href={`/api/v1/sales/${sale.id}/pdf`} download>
              <FileText className="mr-1.5 h-4 w-4 text-[#172B4D]" />
              Download PDF
            </a>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setWaResult(null);
              setWaOpen(true);
            }}
            className="border-[#16B8A6]/40 text-navy"
          >
            <MessageCircle className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
            WhatsApp Bill
          </Button>
          {canProcessReturnNow ? (
            <Button type="button" variant="outline" onClick={() => setReturnOpen(true)}>
              <RotateCcw className="mr-1.5 h-4 w-4" />
              {t.pos.processReturn}
            </Button>
          ) : null}
          {canVoid && isCompleted ? (
            <Button type="button" variant="destructive" onClick={() => setVoidOpen(true)}>
              <Ban className="mr-1.5 h-4 w-4" />
              {t.pos.voidBill}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Receipt Container (80mm / A4 friendly) */}
      <Card className="mx-auto max-w-2xl print:border-0 print:shadow-none">
        <CardContent className="space-y-4 p-6">
          <div className="border-b border-border pb-4 text-center">
            <h1 className="text-xl font-bold text-primary">{sale.store.name}</h1>
            {sale.store.address ? (
              <p className="text-xs text-muted-foreground">{sale.store.address}</p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {sale.store.phone ? `Ph: ${sale.store.phone}` : ""}
              {sale.store.gstin ? ` · GSTIN: ${sale.store.gstin}` : ""}
            </p>
            {sale.store.receiptHeader ? (
              <p className="mt-1 text-xs italic text-muted-foreground">{sale.store.receiptHeader}</p>
            ) : null}
          </div>

          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <div>
              <div>
                <strong>Invoice:</strong>{" "}
                <span className="font-mono">{sale.invoiceNumber || "HELD"}</span>
              </div>
              <div>
                <strong>Customer:</strong> {sale.customer?.name || t.pos.walkInCustomer}
              </div>
            </div>
            <div className="text-right">
              <div>
                <strong>Date:</strong>{" "}
                {new Date(sale.saleDate).toLocaleString("en-IN", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </div>
              <div>
                <strong>Status:</strong>{" "}
                <Badge variant={sale.status === "CANCELLED" ? "destructive" : "outline"}>
                  {sale.status}
                </Badge>
              </div>
            </div>
          </div>

          {sale.voidReason ? (
            <div className="rounded bg-destructive/10 px-3 py-2 text-xs text-destructive">
              Void Reason: {sale.voidReason}
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Rate</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sale.items.map((it) => (
                <TableRow key={it.id}>
                  <TableCell>
                    <div className="text-sm font-medium text-primary">{it.productName}</div>
                    {Number(it.returnedBaseQty) > 0 ? (
                      <div className="text-[11px] text-amber-700">
                        Returned: {it.returnedBaseQty} base units
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {it.unitQty} {it.unitSymbol}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <MoneyDisplay amount={it.unitPrice} />
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    <MoneyDisplay amount={it.lineTotal} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="space-y-1 border-t border-border pt-3 text-sm">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Discount:</span>
              <span className="tabular-nums">-₹{sale.discountAmount}</span>
            </div>
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Taxable Value:</span>
              <span className="tabular-nums">₹{sale.taxableAmount}</span>
            </div>
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>GST ({sale.store.gstRegistrationType}):</span>
              <span className="tabular-nums">₹{sale.taxAmount}</span>
            </div>
            <div className="flex justify-between border-t border-border pt-2 text-lg font-bold text-primary">
              <span>Grand Total:</span>
              <span className="tabular-nums">
                <MoneyDisplay amount={sale.grandTotal} />
              </span>
            </div>
          </div>

          <div className="space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
            {sale.payments.map((p) => (
              <div key={p.id} className="flex justify-between">
                <span>
                  Paid ({p.paymentMethod}
                  {p.referenceNumber ? ` · ${p.referenceNumber}` : ""}):
                </span>
                <span className="tabular-nums">₹{p.amount}</span>
              </div>
            ))}
            {Number(sale.creditAmount) > 0 ? (
              <div className="flex justify-between font-semibold text-amber-700">
                <span>Added to Customer Udhaar:</span>
                <span className="tabular-nums">₹{sale.creditAmount}</span>
              </div>
            ) : null}
          </div>

          {sale.store.receiptFooter ? (
            <p className="border-t border-border pt-3 text-center text-xs text-muted-foreground">
              {sale.store.receiptFooter}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {sale.returns.length > 0 ? (
        <Card className="mx-auto max-w-2xl print:hidden">
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-semibold text-primary">Returns Issued</h2>
            {sale.returns.map((r) => (
              <div
                key={r.id}
                className="flex justify-between rounded border border-border px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-primary">{r.returnNumber}</span> ·{" "}
                  {r.reason}
                </div>
                <span className="font-semibold">
                  ₹{r.totalRefundAmount} ({r.refundMode})
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* Void Dialog */}
      <Dialog open={voidOpen} onOpenChange={setVoidOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-destructive">{t.pos.voidBill}</DialogTitle>
            <DialogDescription>
              Reverses stock, cashbook receipts, Udhaar balance, and GL entries atomically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleVoid} className="space-y-3">
            {voidError ? (
              <div className="rounded bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {voidError}
              </div>
            ) : null}
            <Input
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Reason for cancellation *"
              minLength={3}
              required
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setVoidOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={voiding}>
                {voiding ? "Voiding..." : "Confirm Void"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Sales Return Dialog */}
      <Dialog open={returnOpen} onOpenChange={setReturnOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">{t.pos.processReturn}</DialogTitle>
            <DialogDescription>
              Restores shelf stock at original sale cost and refunds customer.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleReturn} className="space-y-3">
            {retError ? (
              <div className="rounded bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {retError}
              </div>
            ) : null}
            <select
              value={retItemId}
              onChange={(e) => setRetItemId(e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
            >
              {returnableItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.productName} (Bought {it.unitQty} {it.unitSymbol})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <Input
                type="number"
                step="0.001"
                min="0.001"
                value={retQty}
                onChange={(e) => setRetQty(e.target.value)}
                required
              />
              <select
                value={retMode}
                onChange={(e) =>
                  setRetMode(
                    e.target.value as "CASH" | "UPI" | "REDUCE_UDHAAR" | "EXCHANGE_CREDIT",
                  )
                }
                className="flex h-10 w-full rounded-md border border-input bg-card px-2 text-sm"
              >
                <option value="CASH">Cash Refund</option>
                <option value="UPI">UPI Refund</option>
                {sale.customer ? (
                  <>
                    <option value="REDUCE_UDHAAR">Reduce Udhaar</option>
                    <option value="EXCHANGE_CREDIT">Exchange Credit</option>
                  </>
                ) : null}
              </select>
            </div>
            <Input
              value={retReason}
              onChange={(e) => setRetReason(e.target.value)}
              placeholder="Return reason *"
              minLength={3}
              required
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReturnOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={returning}
                className="bg-accent text-accent-foreground hover:bg-accent/90"
              >
                {returning ? "Processing..." : "Issue Return"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* WhatsApp Share Dialog */}
      <Dialog open={waOpen} onOpenChange={setWaOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">Share Digital Bill on WhatsApp</DialogTitle>
            <DialogDescription>
              Logs delivery attempt to WhatsApp Outbox and generates a pre-filled WhatsApp link.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSendWhatsApp} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-primary">
                Customer Mobile Number (10 digits or +91)
              </label>
              <Input
                value={waPhone}
                onChange={(e) => setWaPhone(e.target.value)}
                placeholder="9876543210"
                required
              />
            </div>
            {waResult ? (
              <div className="min-w-0 space-y-2 rounded-md border border-[#16B8A6]/40 bg-[#F4F7FA] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-navy">WhatsApp Status:</span>
                  <Badge variant="outline">
                    {waResult.status === "SENT_API"
                      ? "Sent Automatically"
                      : waResult.status === "FAILED"
                        ? "Failed"
                        : "Ready to Send"}
                  </Badge>
                </div>
                <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-all rounded border border-border/60 bg-white p-2.5 text-xs leading-relaxed text-slate-700">
                  {waResult.messageBody}
                </pre>
                <a
                  href={waResult.waMeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center rounded-md bg-[#16B8A6] px-3 py-2 font-medium text-white hover:bg-[#13a090]"
                >
                  Open WhatsApp Chat
                </a>
              </div>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={handleDownloadEscPos}>
                Download .bin ESC/POS
              </Button>
              <Button
                type="submit"
                disabled={waSending}
                className="bg-[#172B4D] text-white hover:bg-[#10203b]"
              >
                {waSending ? "Preparing..." : "Generate & Log"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
