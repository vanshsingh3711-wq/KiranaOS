"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileUp, Plus, ScanBarcode, ScanText, Trash2 } from "lucide-react";
import { BarcodeScannerDialog } from "@/components/shared/barcode-scanner-dialog";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { VerifiedPurchaseDraftExtraction } from "@/modules/purchases/invoice-ocr.service";
import { PurchaseSubnav } from "@/components/purchases/purchase-subnav";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";

export interface PurchaseFormProductOption {
  id: string;
  name: string;
  sku: string;
  gstRate: string;
  purchasePrice: string;
  trackBatches: boolean;
  trackExpiry: boolean;
  defaultPurchaseUnitId: string;
  units: Array<{
    unitId: string;
    symbol: string;
    name: string;
    factorToBase: string;
  }>;
}

export interface PurchaseFormPoPrefill {
  id: string;
  poNumber: string;
  supplierId: string;
  items: Array<{
    productId: string;
    unitId: string;
    remainingQty: string;
    expectedUnitPrice: string;
  }>;
}

interface LineState {
  key: string;
  productId: string;
  unitId: string;
  unitQty: string;
  unitPrice: string;
  discountAmount: string;
  gstRate: string;
  batchNumber: string;
  expiryDate: string;
}

function buildDefaultLine(
  prod: PurchaseFormProductOption | undefined,
  override?: { productId: string; unitId: string; unitQty: string; unitPrice: string },
  productsList: PurchaseFormProductOption[] = [],
): LineState {
  const targetProd =
    override ? productsList.find((p) => p.id === override.productId) ?? prod : prod;

  return {
    key: crypto.randomUUID(),
    productId: targetProd?.id ?? "",
    unitId: override?.unitId ?? targetProd?.defaultPurchaseUnitId ?? "",
    unitQty: override?.unitQty ?? "1",
    unitPrice: override?.unitPrice ?? targetProd?.purchasePrice ?? "0.00",
    discountAmount: "0.00",
    gstRate: targetProd?.gstRate ?? "0.00",
    batchNumber: "",
    expiryDate: "",
  };
}

export function PurchaseEntryForm({
  suppliers,
  products,
  gstRegistrationType,
  prefillPo,
}: {
  suppliers: Array<{ id: string; name: string }>;
  products: PurchaseFormProductOption[];
  gstRegistrationType: "UNREGISTERED" | "COMPOSITION" | "REGULAR";
  prefillPo?: PurchaseFormPoPrefill | null;
}) {
  const { t } = useLocale();
  const { toast } = useToast();
  const router = useRouter();

  const [supplierId, setSupplierId] = React.useState(
    prefillPo?.supplierId ?? suppliers[0]?.id ?? "",
  );
  const [supplierInvoiceNo, setSupplierInvoiceNo] = React.useState("");
  const [dueDate, setDueDate] = React.useState("");
  const [freightCharges, setFreightCharges] = React.useState("0.00");
  const [notes, setNotes] = React.useState("");

  const [lines, setLines] = React.useState<LineState[]>(() => {
    if (prefillPo && prefillPo.items.length > 0) {
      return prefillPo.items.map((pi) =>
        buildDefaultLine(
          products[0],
          {
            productId: pi.productId,
            unitId: pi.unitId,
            unitQty: Number(pi.remainingQty) > 0 ? pi.remainingQty : "1",
            unitPrice: pi.expectedUnitPrice,
          },
          products,
        ),
      );
    }
    return [buildDefaultLine(products[0])];
  });

  const [payNow, setPayNow] = React.useState(false);
  const [payAmount, setPayAmount] = React.useState("");
  const [payMethod, setPayMethod] = React.useState<
    "CASH" | "UPI" | "BANK_TRANSFER" | "CARD" | "CHEQUE"
  >("UPI");
  const [payRef, setPayRef] = React.useState("");

  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  // Invoice OCR / Bill Parser modal
  const [ocrOpen, setOcrOpen] = React.useState(false);
  const [ocrText, setOcrText] = React.useState("");
  const [ocrFile, setOcrFile] = React.useState<{ base64: string; mimeType: string; name: string } | null>(null);
  const [ocrLoading, setOcrLoading] = React.useState(false);
  const [ocrPreview, setOcrPreview] = React.useState<VerifiedPurchaseDraftExtraction | null>(null);
  const [barcodeScannerOpen, setBarcodeScannerOpen] = React.useState(false);

  const handlePurchaseBarcodeScan = async (code: string) => {
    try {
      const res = await fetch(`/api/v1/products/lookup?q=${encodeURIComponent(code)}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.data?.items?.length) {
        toast({
          title: `Unknown barcode: ${code}`,
          description: "Add this product in Catalog (/products/new) before receiving stock.",
          variant: "destructive",
        });
        return;
      }
      const matched = json.data.items[0] as { id: string; name: string; matchedUnitId?: string };
      const prod = products.find((p) => p.id === matched.id);
      if (!prod) {
        toast({ title: "Product inactive or missing from form", variant: "destructive" });
        return;
      }
      const unitIdToUse = prod.defaultPurchaseUnitId;
      setLines((prev) => {
        const existingIdx = prev.findIndex((l) => l.productId === prod.id);
        if (existingIdx >= 0) {
          return prev.map((l, idx) =>
            idx === existingIdx
              ? { ...l, unitQty: String(Number(l.unitQty || 0) + 1) }
              : l,
          );
        }
        return [
          ...prev,
          buildDefaultLine(
            prod,
            {
              productId: prod.id,
              unitId: unitIdToUse,
              unitQty: "1",
              unitPrice: prod.purchasePrice,
            },
            products,
          ),
        ];
      });
      toast({ title: `Added ${prod.name}`, description: `Scanned barcode ${code}` });
    } catch {
      toast({ title: "Lookup failed", variant: "destructive" });
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1]! : dataUrl;
      setOcrFile({ base64, mimeType: f.type || "image/jpeg", name: f.name });
    };
    reader.readAsDataURL(f);
  };

  const handleExtractInvoice = async () => {
    setOcrLoading(true);
    try {
      const res = await fetch("/api/v1/purchases/extract-invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          ocrFile
            ? { fileBase64: ocrFile.base64, mimeType: ocrFile.mimeType }
            : { rawText: ocrText },
        ),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Invoice extraction failed",
          description: json?.error?.message || "Could not parse supplier invoice",
          variant: "destructive",
        });
        return;
      }
      setOcrPreview(json.data as VerifiedPurchaseDraftExtraction);
    } finally {
      setOcrLoading(false);
    }
  };

  const handleApplyExtractedDraft = () => {
    if (!ocrPreview) return;
    if (ocrPreview.matchedSupplierId) {
      setSupplierId(ocrPreview.matchedSupplierId);
    }
    if (ocrPreview.invoiceNumber) {
      setSupplierInvoiceNo(ocrPreview.invoiceNumber);
    }
    const nextLines: LineState[] = ocrPreview.items.map((it) => {
      const fallbackProd = products[0];
      const matchedProd =
        (it.matchedProductId ? products.find((p) => p.id === it.matchedProductId) : null) ??
        fallbackProd;
      return {
        key: crypto.randomUUID(),
        productId: matchedProd?.id ?? "",
        unitId: it.matchedUnitId ?? matchedProd?.defaultPurchaseUnitId ?? "",
        unitQty: it.qty,
        unitPrice: it.unitPrice,
        discountAmount: "0.00",
        gstRate: it.gstRate,
        batchNumber: "",
        expiryDate: "",
      };
    });
    if (nextLines.length > 0) {
      setLines(nextLines);
    }
    toast({
      title: "Draft applied from supplier bill",
      description: `${ocrPreview.matchedCount} matched SKU(s), ${ocrPreview.unmatchedCount} needing manual SKU selection.`,
    });
    setOcrOpen(false);
  };

  const updateLineProduct = (idx: number, nextProductId: string) => {
    const prod = products.find((p) => p.id === nextProductId);
    setLines((prev) =>
      prev.map((l, i) =>
        i === idx
          ? {
              ...l,
              productId: nextProductId,
              unitId: prod?.defaultPurchaseUnitId ?? prod?.units[0]?.unitId ?? "",
              unitPrice: prod?.purchasePrice ?? "0.00",
              gstRate: prod?.gstRate ?? "0.00",
            }
          : l,
      ),
    );
  };

  const updateLineField = <K extends keyof LineState>(
    idx: number,
    field: K,
    value: LineState[K],
  ) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, [field]: value } : l)));
  };

  const removeLine = (idx: number) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  // Client preview summary
  let previewTaxable = 0;
  let previewTax = 0;
  for (const l of lines) {
    const qty = Number(l.unitQty || 0);
    const rate = Number(l.unitPrice || 0);
    const disc = Number(l.discountAmount || 0);
    const gst = Number(l.gstRate || 0);
    const taxable = Math.max(0, qty * rate - disc);
    const tax = (taxable * gst) / 100;
    previewTaxable += taxable;
    previewTax += tax;
  }
  const previewFreight = Math.max(0, Number(freightCharges || 0));
  const previewGrandTotal = previewTaxable + previewTax + previewFreight;
  const previewInvAdd =
    gstRegistrationType === "REGULAR" ? previewTaxable + previewFreight : previewGrandTotal;
  const previewPaid = payNow ? Math.max(0, Number(payAmount || 0)) : 0;
  const previewPayable = Math.max(0, previewGrandTotal - previewPaid);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const payload = {
        supplierId,
        ...(prefillPo ? { purchaseOrderId: prefillPo.id } : {}),
        supplierInvoiceNo: supplierInvoiceNo.trim() || null,
        dueDate: dueDate.trim() || null,
        freightCharges: freightCharges.trim() || "0.00",
        notes: notes.trim() || null,
        items: lines.map((l) => ({
          productId: l.productId,
          unitId: l.unitId,
          unitQty: l.unitQty,
          unitPrice: l.unitPrice,
          discountAmount: l.discountAmount || "0.00",
          gstRate: l.gstRate || "0.00",
          batchNumber: l.batchNumber.trim() || null,
          expiryDate: l.expiryDate.trim() || null,
        })),
        ...(payNow && Number(payAmount) > 0
          ? {
              initialPayment: {
                amount: payAmount,
                paymentMethod: payMethod,
                referenceNumber: payRef.trim() || null,
              },
            }
          : {}),
      };

      const res = await fetch("/api/v1/purchases", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to record purchase");
        setSubmitting(false);
        return;
      }

      toast({
        title: "Purchase recorded",
        description: `${json.data.purchaseNumber} — Stock & supplier ledger updated.`,
      });
      router.push(`/purchases/${json.data.id}`);
    } catch {
      setErrorMsg("Network error saving purchase bill");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PurchaseSubnav active="new" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setOcrPreview(null);
            setOcrOpen(true);
          }}
          className="border-[#16B8A6]/40 text-navy"
        >
          <ScanText className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
          Import / Scan Supplier Bill
        </Button>
      </div>

      {suppliers.length === 0 || products.length === 0 ? (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            Create at least one active Supplier and one active Product before recording a purchase.
          </CardContent>
        </Card>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          {errorMsg ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {errorMsg}
            </div>
          ) : null}

          {prefillPo ? (
            <div className="rounded-md border border-accent/40 bg-accent/10 px-4 py-2.5 text-sm text-primary">
              Receiving against Purchase Order <strong className="font-mono">{prefillPo.poNumber}</strong>
            </div>
          ) : null}

          <Card>
            <CardContent className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-primary">{t.purchases.supplier} *</label>
                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  required
                  className="flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-primary">
                  {t.purchases.supplierInvoiceNo}
                </label>
                <Input
                  value={supplierInvoiceNo}
                  onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                  placeholder="SUP-INV-2026-11"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-primary">{t.purchases.dueDate}</label>
                <Input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-primary">{t.purchases.freight}</label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={freightCharges}
                  onChange={(e) => setFreightCharges(e.target.value)}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-4 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-primary">Purchase Line Items</h2>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setBarcodeScannerOpen(true)}
                    className="border-[#16B8A6]/40 text-navy"
                  >
                    <ScanBarcode className="mr-1 h-4 w-4 text-[#16B8A6]" />
                    Scan Barcode
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setLines((prev) => [...prev, buildDefaultLine(products[0])])}
                  >
                    <Plus className="mr-1 h-4 w-4" />
                    Add Row
                  </Button>
                </div>
              </div>

              <div className="space-y-3">
                {lines.map((line, idx) => {
                  const prod = products.find((p) => p.id === line.productId);
                  return (
                    <div
                      key={line.key}
                      className="grid grid-cols-1 gap-2 rounded-md border border-border p-3 lg:grid-cols-12"
                    >
                      <div className="lg:col-span-3">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          Product
                        </label>
                        <select
                          value={line.productId}
                          onChange={(e) => updateLineProduct(idx, e.target.value)}
                          className="flex h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
                        >
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.sku})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="lg:col-span-2">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          Unit
                        </label>
                        <select
                          value={line.unitId}
                          onChange={(e) => updateLineField(idx, "unitId", e.target.value)}
                          className="flex h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
                        >
                          {prod?.units.map((u) => (
                            <option key={u.unitId} value={u.unitId}>
                              {u.symbol} (×{Number(u.factorToBase)})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="lg:col-span-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          Qty
                        </label>
                        <Input
                          type="number"
                          step="0.001"
                          min="0.001"
                          value={line.unitQty}
                          onChange={(e) => updateLineField(idx, "unitQty", e.target.value)}
                          className="h-9"
                          required
                        />
                      </div>

                      <div className="lg:col-span-2">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          Net Rate (₹)
                        </label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={line.unitPrice}
                          onChange={(e) => updateLineField(idx, "unitPrice", e.target.value)}
                          className="h-9"
                          required
                        />
                      </div>

                      <div className="lg:col-span-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          GST %
                        </label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          value={line.gstRate}
                          onChange={(e) => updateLineField(idx, "gstRate", e.target.value)}
                          className="h-9"
                        />
                      </div>

                      <div className="lg:col-span-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          Batch{prod?.trackBatches ? " *" : ""}
                        </label>
                        <Input
                          value={line.batchNumber}
                          onChange={(e) => updateLineField(idx, "batchNumber", e.target.value)}
                          required={Boolean(prod?.trackBatches)}
                          placeholder="Batch"
                          className="h-9"
                        />
                      </div>

                      <div className="lg:col-span-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          Expiry{prod?.trackExpiry ? " *" : ""}
                        </label>
                        <Input
                          type="date"
                          value={line.expiryDate}
                          onChange={(e) => updateLineField(idx, "expiryDate", e.target.value)}
                          required={Boolean(prod?.trackExpiry)}
                          className="h-9 px-1 text-xs"
                        />
                      </div>

                      <div className="flex items-end justify-end lg:col-span-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => removeLine(idx)}
                          disabled={lines.length === 1}
                          aria-label="Remove row"
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-4 p-4">
              <div className="flex flex-col justify-between gap-4 sm:flex-row">
                <div className="space-y-3 sm:w-1/2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-primary">
                    <input
                      type="checkbox"
                      checked={payNow}
                      onChange={(e) => {
                        setPayNow(e.target.checked);
                        if (e.target.checked && !payAmount) {
                          setPayAmount(previewGrandTotal.toFixed(2));
                        }
                      }}
                      className="h-4 w-4 accent-[#16B8A6]"
                    />
                    Record Immediate Payment at Receipt
                  </label>

                  {payNow ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        placeholder="Amount"
                      />
                      <select
                        value={payMethod}
                        onChange={(e) =>
                          setPayMethod(
                            e.target.value as
                              | "CASH"
                              | "UPI"
                              | "BANK_TRANSFER"
                              | "CARD"
                              | "CHEQUE",
                          )
                        }
                        className="h-10 rounded-md border border-input bg-card px-2 text-sm"
                      >
                        <option value="CASH">Cash</option>
                        <option value="UPI">UPI</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="CARD">Card</option>
                        <option value="CHEQUE">Cheque</option>
                      </select>
                      <Input
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        placeholder="Ref / UTR"
                      />
                    </div>
                  ) : null}

                  <Input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Bill notes (optional)"
                  />
                </div>

                <div className="space-y-1.5 rounded-md bg-muted/60 p-4 text-sm sm:w-80">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Taxable Goods:</span>
                    <span className="tabular-nums">
                      <MoneyDisplay amount={previewTaxable.toFixed(2)} />
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">GST ({gstRegistrationType}):</span>
                    <span className="tabular-nums">
                      <MoneyDisplay amount={previewTax.toFixed(2)} />
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Freight:</span>
                    <span className="tabular-nums">
                      <MoneyDisplay amount={previewFreight.toFixed(2)} />
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-2 font-bold text-primary">
                    <span>Grand Total:</span>
                    <span className="tabular-nums">
                      <MoneyDisplay amount={previewGrandTotal.toFixed(2)} />
                    </span>
                  </div>
                  <p className="pt-2 text-xs text-muted-foreground">
                    Adds <strong>₹{previewInvAdd.toFixed(2)}</strong> to Inventory Asset and{" "}
                    <strong>₹{previewPayable.toFixed(2)}</strong> to Supplier Payable.
                  </p>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="submit"
                  disabled={submitting}
                  className="bg-accent text-accent-foreground hover:bg-accent/90"
                >
                  {submitting ? "Posting Receipt..." : "Post Purchase Receipt"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      )}

      {/* Supplier Invoice OCR / Text Import Modal */}
      <Dialog open={ocrOpen} onOpenChange={setOcrOpen}>
        <DialogContent className="max-w-2xl bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-primary">
              <FileUp className="h-5 w-5 text-[#16B8A6]" />
              Import Supplier Bill (OCR / Bill Text)
            </DialogTitle>
            <DialogDescription>
              Upload a GST invoice image/PDF (requires GEMINI_API_KEY) or paste supplier bill text / CSV lines to match SKUs automatically.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={handleFileSelect}
                className="max-w-xs text-xs"
              />
              {ocrFile ? (
                <Badge variant="outline">
                  Selected: {ocrFile.name}{" "}
                  <button
                    type="button"
                    onClick={() => setOcrFile(null)}
                    className="ml-1.5 text-destructive"
                  >
                    ×
                  </button>
                </Badge>
              ) : null}
            </div>

            <div>
              <label className="mb-1 block font-medium text-primary">
                Or Paste Invoice Text / CSV Lines (`Product Name, Qty, Rate, GST%`)
              </label>
              <textarea
                rows={4}
                value={ocrText}
                onChange={(e) => setOcrText(e.target.value)}
                placeholder={"Amul Distributors\nGSTIN: 27ABCDE1234F1Z5\nInvoice No: INV-884\nAmul Butter 500g, 5, 2300.00, 12"}
                className="w-full rounded-md border border-input bg-card p-2.5 text-xs"
              />
            </div>

            <Button
              type="button"
              onClick={() => void handleExtractInvoice()}
              disabled={ocrLoading || (!ocrText.trim() && !ocrFile)}
              className="bg-[#172B4D] text-white hover:bg-[#10203b]"
            >
              {ocrLoading ? "Extracting..." : "Parse & Match Catalog"}
            </Button>

            {ocrPreview ? (
              <div className="space-y-2 rounded-md border border-[#16B8A6]/40 bg-[#F4F7FA] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong>Supplier:</strong>{" "}
                    {ocrPreview.matchedSupplierName || ocrPreview.supplierName || "Not matched"}
                    {ocrPreview.invoiceNumber ? ` · Inv: ${ocrPreview.invoiceNumber}` : ""}
                  </div>
                  <Badge variant="outline">{ocrPreview.extractionMode}</Badge>
                </div>
                <div className="max-h-44 space-y-1.5 overflow-y-auto">
                  {ocrPreview.items.map((it, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between rounded bg-white px-2.5 py-1.5"
                    >
                      <div>
                        <div className="font-medium text-navy">{it.rawDescription}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {it.matchedProductName
                            ? `Matched -> ${it.matchedProductName} (${Math.round(it.confidence * 100)}%)`
                            : "No exact catalog match (review after applying)"}
                        </div>
                      </div>
                      <div className="text-right font-mono">
                        {it.qty} × ₹{it.unitPrice} ({it.gstRate}%)
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOcrOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!ocrPreview}
              onClick={handleApplyExtractedDraft}
              className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
            >
              Apply Verified Draft to Form
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BarcodeScannerDialog
        open={barcodeScannerOpen}
        onOpenChange={setBarcodeScannerOpen}
        title="Scan Item Barcode for Purchase"
        description="Scan a product barcode to add it or increment its quantity on this purchase receipt."
        onDetected={(code) => void handlePurchaseBarcodeScan(code)}
      />
    </div>
  );
}
