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
import type { CategoryDto } from "@/modules/catalog/category.service";
import type { InventoryBalanceDto } from "@/modules/inventory/inventory.queries";

interface ProductUnitOption {
  unitId: string;
  code: string;
  symbol: string;
  name: string;
  factorToBase: string;
}

interface ProductDetailPayload {
  id: string;
  purchasePrice?: string;
  defaultPurchaseUnit: { id: string };
  baseUnit: { id: string };
  units: ProductUnitOption[];
}

function useProductUnitsForDialog(
  productId: string,
  options: {
    unitMode: "purchase" | "base";
    onLoadedUnit: (unitId: string, detail: ProductDetailPayload) => void;
  },
) {
  const [loaded, setLoaded] = React.useState<{
    productId: string;
    units: ProductUnitOption[];
  } | null>(null);
  const onLoadedRef = React.useRef(options.onLoadedUnit);

  React.useEffect(() => {
    onLoadedRef.current = options.onLoadedUnit;
  });

  React.useEffect(() => {
    if (!productId) {
      return;
    }
    let active = true;
    const controller = new AbortController();
    fetch(`/api/v1/products/${productId}`, { cache: "no-store", signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!active || !json.ok || !json.data) return;
        const detail = json.data as ProductDetailPayload;
        setLoaded({ productId, units: detail.units });
        const preferredUnit =
          options.unitMode === "purchase"
            ? detail.defaultPurchaseUnit?.id || detail.baseUnit.id
            : detail.baseUnit.id;
        onLoadedRef.current(preferredUnit, detail);
      })
      .catch(() => {
        // Ignore abort / network fallback
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [productId, options.unitMode]);

  return productId && loaded?.productId === productId ? loaded.units : [];
}

function OpeningStockForm({
  products,
  preselectedProduct,
  onCancel,
  onSuccess,
}: {
  products: InventoryBalanceDto[];
  preselectedProduct?: InventoryBalanceDto | null;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const { t } = useLocale();
  const { toast } = useToast();

  const initialId = preselectedProduct?.productId ?? products[0]?.productId ?? "";
  const [productId, setProductId] = React.useState(initialId);
  const [unitId, setUnitId] = React.useState("");
  const [qty, setQty] = React.useState("");
  const [unitCost, setUnitCost] = React.useState("");
  const [batchNumber, setBatchNumber] = React.useState("");
  const [expiryDate, setExpiryDate] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const units = useProductUnitsForDialog(productId, {
    unitMode: "purchase",
    onLoadedUnit: (preferredUnit, detail) => {
      setUnitId(preferredUnit);
      if (detail.purchasePrice !== undefined) {
        setUnitCost(detail.purchasePrice);
      }
    },
  });

  const selectedProduct = products.find((p) => p.productId === productId);

  const handleProductChange = (nextId: string) => {
    setProductId(nextId);
    setUnitId("");
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/v1/inventory/opening-stock", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          productId,
          ...(unitId ? { unitId } : {}),
          qty,
          unitCost: unitCost || "0",
          batchNumber: batchNumber.trim() || null,
          expiryDate: expiryDate.trim() || null,
          notes: notes.trim() || null,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to record opening stock");
        setSubmitting(false);
        return;
      }

      toast({
        title: "Opening stock recorded",
        description: `${json.data.productName} (+${json.data.qtyDeltaBase} base units)`,
      });
      onSuccess();
    } catch {
      setErrorMsg("Network error while saving opening stock");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {errorMsg ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-primary">{t.inventory.product}</label>
        <select
          value={productId}
          onChange={(e) => handleProductChange(e.target.value)}
          required
          className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {products.map((p) => (
            <option key={p.productId} value={p.productId}>
              {p.name} ({p.sku})
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">{t.inventory.unit}</label>
          <select
            value={unitId}
            onChange={(e) => setUnitId(e.target.value)}
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {units.length > 0 ? (
              units.map((u) => (
                <option key={u.unitId} value={u.unitId}>
                  {u.name} ({u.symbol}) × {Number(u.factorToBase)}
                </option>
              ))
            ) : selectedProduct ? (
              <option value={selectedProduct.baseUnit.id}>
                {selectedProduct.baseUnit.name} ({selectedProduct.baseUnit.symbol})
              </option>
            ) : null}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">{t.inventory.quantity}</label>
          <Input
            type="number"
            step="0.001"
            min="0.001"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="e.g. 24"
            required
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-primary">{t.inventory.unitCost}</label>
        <Input
          type="number"
          step="0.01"
          min="0"
          value={unitCost}
          onChange={(e) => setUnitCost(e.target.value)}
          placeholder="e.g. 42.50"
          required
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">
            {t.inventory.batchNumber} {selectedProduct?.trackBatches ? "*" : "(Optional)"}
          </label>
          <Input
            value={batchNumber}
            onChange={(e) => setBatchNumber(e.target.value)}
            required={Boolean(selectedProduct?.trackBatches)}
            placeholder="BATCH-01"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">
            {t.inventory.expiryDate} {selectedProduct?.trackExpiry ? "*" : "(Optional)"}
          </label>
          <Input
            type="date"
            value={expiryDate}
            onChange={(e) => setExpiryDate(e.target.value)}
            required={Boolean(selectedProduct?.trackExpiry)}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-primary">{t.inventory.notes}</label>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Opening shelf count"
        />
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          {t.inventory.cancel}
        </Button>
        <Button
          type="submit"
          disabled={submitting || !productId}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          {submitting ? t.inventory.submitting : t.inventory.submit}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function OpeningStockDialog({
  open,
  onOpenChange,
  products,
  preselectedProduct,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  products: InventoryBalanceDto[];
  preselectedProduct?: InventoryBalanceDto | null;
  onSuccess: () => void;
}) {
  const { t } = useLocale();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg bg-card">
        <DialogHeader>
          <DialogTitle className="text-primary">{t.inventory.openingStockBtn}</DialogTitle>
          <DialogDescription>
            Record initial stock balance and unit valuation. Posts Opening Equity to GL.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <OpeningStockForm
            key={preselectedProduct?.productId ?? "default"}
            products={products}
            preselectedProduct={preselectedProduct}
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

type AdjustmentKind = "DAMAGE_WRITE_OFF" | "EXPIRY_WRITE_OFF" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT";

function StockAdjustmentForm({
  products,
  preselectedProductId,
  preselectedMovementType,
  preselectedBatchId,
  onCancel,
  onSuccess,
}: {
  products: InventoryBalanceDto[];
  preselectedProductId?: string | null;
  preselectedMovementType?: AdjustmentKind;
  preselectedBatchId?: string | null;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const { t } = useLocale();
  const { toast } = useToast();

  const initialId = preselectedProductId ?? products[0]?.productId ?? "";
  const [productId, setProductId] = React.useState(initialId);
  const [movementType, setMovementType] = React.useState<AdjustmentKind>(
    preselectedMovementType ?? "DAMAGE_WRITE_OFF",
  );
  const [unitId, setUnitId] = React.useState("");
  const [qty, setQty] = React.useState("");
  const [unitCost, setUnitCost] = React.useState("");
  const [batchNumber, setBatchNumber] = React.useState("");
  const [expiryDate, setExpiryDate] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const units = useProductUnitsForDialog(productId, {
    unitMode: "base",
    onLoadedUnit: (preferredUnit) => {
      setUnitId(preferredUnit);
    },
  });

  const selectedProduct = products.find((p) => p.productId === productId);
  const isInward = movementType === "ADJUSTMENT_IN";

  const handleProductChange = (nextId: string) => {
    setProductId(nextId);
    setUnitId("");
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/v1/inventory/adjustments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          productId,
          movementType,
          ...(unitId ? { unitId } : {}),
          qty,
          ...(isInward && unitCost.trim() ? { unitCost } : {}),
          ...(!isInward && preselectedBatchId ? { batchId: preselectedBatchId } : {}),
          ...(isInward && batchNumber.trim() ? { batchNumber: batchNumber.trim() } : {}),
          ...(isInward && expiryDate.trim() ? { expiryDate: expiryDate.trim() } : {}),
          reason: reason.trim(),
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to record stock adjustment");
        setSubmitting(false);
        return;
      }

      toast({
        title: "Stock adjustment recorded",
        description: `${json.data.productName} (${json.data.qtyDeltaBase} base units)`,
      });
      onSuccess();
    } catch {
      setErrorMsg("Network error while saving stock adjustment");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {errorMsg ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">{t.inventory.product}</label>
          <select
            value={productId}
            onChange={(e) => handleProductChange(e.target.value)}
            required
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
          >
            {products.map((p) => (
              <option key={p.productId} value={p.productId}>
                {p.name} ({p.onHandQty} {p.baseUnit.symbol})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">{t.inventory.movementType}</label>
          <select
            value={movementType}
            onChange={(e) => setMovementType(e.target.value as AdjustmentKind)}
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
          >
            <option value="DAMAGE_WRITE_OFF">Damaged Write-Off (-)</option>
            <option value="EXPIRY_WRITE_OFF">Expired Write-Off (-)</option>
            <option value="ADJUSTMENT_OUT">Manual Deduction (-)</option>
            <option value="ADJUSTMENT_IN">Manual Addition (+)</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">{t.inventory.unit}</label>
          <select
            value={unitId}
            onChange={(e) => setUnitId(e.target.value)}
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
          >
            {units.length > 0 ? (
              units.map((u) => (
                <option key={u.unitId} value={u.unitId}>
                  {u.name} ({u.symbol})
                </option>
              ))
            ) : selectedProduct ? (
              <option value={selectedProduct.baseUnit.id}>{selectedProduct.baseUnit.name}</option>
            ) : null}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">{t.inventory.quantity}</label>
          <Input
            type="number"
            step="0.001"
            min="0.001"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            required
          />
        </div>
      </div>

      {isInward ? (
        <>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-primary">
              {t.inventory.unitCost} (Optional — defaults to current WAC)
            </label>
            <Input
              type="number"
              step="0.01"
              min="0"
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
              placeholder="Leave blank to use current avg cost"
            />
          </div>

          {(selectedProduct?.trackBatches || selectedProduct?.trackExpiry) && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-primary">
                  {t.inventory.batchNumber} *
                </label>
                <Input
                  value={batchNumber}
                  onChange={(e) => setBatchNumber(e.target.value)}
                  required={selectedProduct?.trackBatches}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-primary">
                  {t.inventory.expiryDate} *
                </label>
                <Input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  required={selectedProduct?.trackExpiry}
                />
              </div>
            </div>
          )}
        </>
      ) : null}

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-primary">{t.inventory.reason} *</label>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Torn bag in storeroom / Expired batch removed"
          minLength={3}
          required
        />
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          {t.inventory.cancel}
        </Button>
        <Button
          type="submit"
          disabled={submitting || !productId}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          {submitting ? t.inventory.submitting : t.inventory.submit}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function StockAdjustmentDialog({
  open,
  onOpenChange,
  products,
  preselectedProductId,
  preselectedMovementType,
  preselectedBatchId,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  products: InventoryBalanceDto[];
  preselectedProductId?: string | null;
  preselectedMovementType?: AdjustmentKind;
  preselectedBatchId?: string | null;
  onSuccess: () => void;
}) {
  const { t } = useLocale();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg bg-card">
        <DialogHeader>
          <DialogTitle className="text-primary">{t.inventory.adjustStockBtn}</DialogTitle>
          <DialogDescription>
            Record damaged, expired, or corrected stock. Appends an immutable movement and GL entry.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <StockAdjustmentForm
            key={`${preselectedProductId ?? "none"}-${preselectedMovementType ?? "def"}-${preselectedBatchId ?? "none"}`}
            products={products}
            preselectedProductId={preselectedProductId}
            preselectedMovementType={preselectedMovementType}
            preselectedBatchId={preselectedBatchId}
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

function NewStockCountForm({
  categories,
  products,
  onCancel,
  onCreated,
}: {
  categories: CategoryDto[];
  products: InventoryBalanceDto[];
  onCancel: () => void;
  onCreated: (sessionId: string) => void;
}) {
  const { t } = useLocale();
  const [scopeType, setScopeType] = React.useState<"FULL" | "CATEGORY" | "CUSTOM">("FULL");
  const [categoryId, setCategoryId] = React.useState(categories[0]?.id ?? "");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [notes, setNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const toggleProduct = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/v1/inventory/stock-counts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          scopeType,
          ...(scopeType === "CATEGORY" ? { categoryId } : {}),
          ...(scopeType === "CUSTOM" ? { productIds: selectedIds } : {}),
          notes: notes.trim() || null,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to start stock count");
        setSubmitting(false);
        return;
      }

      onCreated(json.data.id);
    } catch {
      setErrorMsg("Network error creating stock count");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {errorMsg ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-primary">{t.inventory.scope}</label>
        <select
          value={scopeType}
          onChange={(e) => setScopeType(e.target.value as "FULL" | "CATEGORY" | "CUSTOM")}
          className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
        >
          <option value="FULL">Full Store Count (All Active SKUs)</option>
          <option value="CATEGORY">Single Category Count</option>
          <option value="CUSTOM">Selected Products Only</option>
        </select>
      </div>

      {scopeType === "CATEGORY" ? (
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-primary">{t.inventory.category}</label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            required
            className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
          >
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {scopeType === "CUSTOM" ? (
        <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border p-2.5">
          {products.map((p) => (
            <label
              key={p.productId}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted/60"
            >
              <input
                type="checkbox"
                checked={selectedIds.includes(p.productId)}
                onChange={() => toggleProduct(p.productId)}
                className="h-4 w-4 accent-[#16B8A6]"
              />
              <span className="font-medium text-primary">{p.name}</span>
              <span className="text-xs text-muted-foreground">({p.sku})</span>
            </label>
          ))}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-primary">{t.inventory.notes}</label>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Monthly dry-goods cycle count"
        />
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          {t.inventory.cancel}
        </Button>
        <Button
          type="submit"
          disabled={submitting}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          {submitting ? t.inventory.submitting : t.inventory.newCountBtn}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NewStockCountDialog({
  open,
  onOpenChange,
  categories,
  products,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: CategoryDto[];
  products: InventoryBalanceDto[];
  onCreated: (sessionId: string) => void;
}) {
  const { t } = useLocale();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg bg-card">
        <DialogHeader>
          <DialogTitle className="text-primary">{t.inventory.newCountBtn}</DialogTitle>
          <DialogDescription>
            Creates a snapshot count sheet so staff can count shelves while billing continues.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <NewStockCountForm
            categories={categories}
            products={products}
            onCancel={() => onOpenChange(false)}
            onCreated={(id) => {
              onOpenChange(false);
              onCreated(id);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
