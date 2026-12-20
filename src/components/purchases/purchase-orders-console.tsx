"use client";

import * as React from "react";
import Link from "next/link";
import { ClipboardList, Plus, XCircle } from "lucide-react";
import { PurchaseSubnav } from "@/components/purchases/purchase-subnav";
import type { PurchaseFormProductOption } from "@/components/purchases/purchase-entry-form";
import { EmptyState } from "@/components/shared/empty-state";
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

interface PurchaseOrderRow {
  id: string;
  poNumber: string;
  status: string;
  supplier: { id: string; name: string };
  expectedDate: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    productId: string;
    productName: string;
    unitSymbol: string;
    orderedQty: string;
    receivedQty: string;
    expectedUnitPrice: string;
  }>;
}

function CreatePoForm({
  suppliers,
  products,
  onCancel,
  onCreated,
}: {
  suppliers: Array<{ id: string; name: string }>;
  products: PurchaseFormProductOption[];
  onCancel: () => void;
  onCreated: () => void;
}) {
  const { toast } = useToast();
  const [supplierId, setSupplierId] = React.useState(suppliers[0]?.id ?? "");
  const [expectedDate, setExpectedDate] = React.useState("");
  const [productId, setProductId] = React.useState(products[0]?.id ?? "");
  const [unitId, setUnitId] = React.useState(products[0]?.defaultPurchaseUnitId ?? "");
  const [orderedQty, setOrderedQty] = React.useState("1");
  const [expectedUnitPrice, setExpectedUnitPrice] = React.useState(
    products[0]?.purchasePrice ?? "0.00",
  );
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const selectedProduct = products.find((p) => p.id === productId);

  const handleProductChange = (nextId: string) => {
    setProductId(nextId);
    const p = products.find((item) => item.id === nextId);
    if (p) {
      setUnitId(p.defaultPurchaseUnitId);
      setExpectedUnitPrice(p.purchasePrice);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/v1/purchase-orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          supplierId,
          expectedDate: expectedDate.trim() || null,
          status: "ORDERED",
          items: [
            {
              productId,
              unitId,
              orderedQty,
              expectedUnitPrice,
            },
          ],
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to create PO");
        setSubmitting(false);
        return;
      }

      toast({ title: "Purchase Order created", description: json.data.poNumber });
      onCreated();
    } catch {
      setErrorMsg("Network error creating PO");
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
        <label className="text-xs font-medium text-primary">Supplier *</label>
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

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Expected Delivery Date</label>
        <Input
          type="date"
          value={expectedDate}
          onChange={(e) => setExpectedDate(e.target.value)}
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Product *</label>
        <select
          value={productId}
          onChange={(e) => handleProductChange(e.target.value)}
          required
          className="flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
        >
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.sku})
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Unit</label>
          <select
            value={unitId}
            onChange={(e) => setUnitId(e.target.value)}
            className="flex h-10 w-full rounded-md border border-input bg-card px-2 text-sm"
          >
            {selectedProduct?.units.map((u) => (
              <option key={u.unitId} value={u.unitId}>
                {u.symbol}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Qty</label>
          <Input
            type="number"
            step="0.001"
            min="0.001"
            value={orderedQty}
            onChange={(e) => setOrderedQty(e.target.value)}
            required
          />
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Expected Rate</label>
          <Input
            type="number"
            step="0.01"
            min="0"
            value={expectedUnitPrice}
            onChange={(e) => setExpectedUnitPrice(e.target.value)}
            required
          />
        </div>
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
          {submitting ? "Creating..." : "Create PO"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function PurchaseOrdersConsole({
  initialOrders,
  suppliers,
  products,
}: {
  initialOrders: PurchaseOrderRow[];
  suppliers: Array<{ id: string; name: string }>;
  products: PurchaseFormProductOption[];
}) {
  const { t } = useLocale();
  const { toast } = useToast();
  const [orders, setOrders] = React.useState(initialOrders);
  const [dialogOpen, setDialogOpen] = React.useState(false);

  const reload = async () => {
    const res = await fetch("/api/v1/purchase-orders?pageSize=50", { cache: "no-store" });
    const json = await res.json();
    if (json.ok && Array.isArray(json.data)) {
      setOrders(json.data);
    }
  };

  const cancelPo = async (poId: string) => {
    const res = await fetch(`/api/v1/purchase-orders/${poId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "CANCELLED" }),
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      toast({ title: "PO Cancelled", description: json.data.poNumber });
      void reload();
    }
  };

  return (
    <div className="space-y-6">
      <PurchaseSubnav active="orders" />

      <div className="flex justify-end">
        <Button
          type="button"
          onClick={() => setDialogOpen(true)}
          disabled={suppliers.length === 0 || products.length === 0}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {t.purchases.newPoBtn}
        </Button>
      </div>

      <Card>
        <CardContent className="p-4">
          {orders.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title={t.common.noData}
              description="Purchase Orders track planned restocks without touching stock or payables until received."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>PO #</TableHead>
                    <TableHead>{t.purchases.supplier}</TableHead>
                    <TableHead>Items Summary</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Expected</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map((po) => {
                    const canReceive =
                      po.status === "ORDERED" || po.status === "PARTIALLY_RECEIVED";
                    const canCancel = po.status === "DRAFT" || po.status === "ORDERED";
                    return (
                      <TableRow key={po.id}>
                        <TableCell className="font-mono font-semibold text-primary">
                          {po.poNumber}
                        </TableCell>
                        <TableCell className="font-medium text-primary">
                          {po.supplier.name}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {po.items
                            .map(
                              (i) =>
                                `${i.productName}: ${i.receivedQty}/${i.orderedQty} ${i.unitSymbol}`,
                            )
                            .join(", ")}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">
                            {po.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {po.expectedDate || "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            {canReceive ? (
                              <Button
                                asChild
                                size="sm"
                                className="bg-accent text-accent-foreground hover:bg-accent/90"
                              >
                                <Link href={`/purchases/new?poId=${po.id}`}>Receive Bill</Link>
                              </Button>
                            ) : null}
                            {canCancel ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void cancelPo(po.id)}
                              >
                                <XCircle className="mr-1 h-3.5 w-3.5" />
                                Cancel
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">{t.purchases.newPoBtn}</DialogTitle>
            <DialogDescription>
              Create a planned Purchase Order (does not modify stock or supplier balance).
            </DialogDescription>
          </DialogHeader>
          {dialogOpen ? (
            <CreatePoForm
              suppliers={suppliers}
              products={products}
              onCancel={() => setDialogOpen(false)}
              onCreated={() => {
                setDialogOpen(false);
                void reload();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
