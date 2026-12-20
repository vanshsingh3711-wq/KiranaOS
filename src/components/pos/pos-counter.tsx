"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CloudOff,
  Clock,
  CreditCard,
  Mic,
  Minus,
  PauseCircle,
  Plus,
  Scale,
  ScanBarcode,
  Search,
  ShoppingCart,
  Trash2,
  UserPlus,
  Wifi,
} from "lucide-react";
import { OfflineQueueDrawer } from "@/components/pos/offline-queue-drawer";
import { BarcodeScannerDialog } from "@/components/shared/barcode-scanner-dialog";
import { KiranaVoiceAssistant } from "@/components/voice/kirana-voice-assistant";
import {
  enqueueOfflineSale,
  listOfflineSales,
  loadCatalogSnapshot,
  putOfflineSale,
  removeOfflineSale,
  saveCatalogSnapshot,
  syncOfflineSalesQueue,
  type OfflineQueuedSale,
} from "@/modules/offline/pos-queue";
import {
  convertScaleKgToUnitQty,
  isWeightBasedUnitSymbol,
  parseWeightFrame,
} from "@/modules/pos/weighing-scale";
import { advanceWedgeScannerBuffer } from "@/modules/quick-entry/rush-helpers";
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
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";
import { computePosSaleTotals } from "@/modules/pos/pricing";
import { formatAutoWhatsAppSuffix } from "@/modules/whatsapp/auto-toast";
import { formatFixedMoney } from "@/shared/decimal/money";

export interface PosProductUnitOption {
  unitId: string;
  symbol: string;
  name: string;
  factorToBase: string;
  unitSellingPrice: string | null;
}

export interface PosProductCatalogItem {
  id: string;
  name: string;
  searchAliases?: string | null;
  brand: string | null;
  sku: string;
  barcode: string | null;
  sellingPrice: string;
  mrp: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: string;
  onHandQty: string;
  baseUnitSymbol: string;
  defaultSaleUnitId: string;
  units: PosProductUnitOption[];
}

export interface PosCustomerOption {
  id: string;
  name: string;
  phone: string | null;
  creditLimit: string | null;
  currentBalance: string;
}

export interface HeldSaleSummary {
  id: string;
  saleDate: string;
  customerId: string | null;
  customerName: string | null;
  grandTotal: string;
  items: Array<{
    productId: string;
    unitId: string;
    unitQty: string;
    unitPrice: string;
    lineDiscountAmount: string;
  }>;
}

interface CartRow {
  productId: string;
  productName: string;
  sku: string;
  unitId: string;
  unitQty: string;
  unitPrice: string;
  lineDiscountAmount: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: string;
  factorToBase: string;
  units: PosProductUnitOption[];
}

const DRAFT_STORAGE_KEY = "kiranaos_pos_draft_v1";

function resolveUnitRate(product: PosProductCatalogItem, unitId: string): {
  unitPrice: string;
  factorToBase: string;
} {
  const unitOpt = product.units.find((u) => u.unitId === unitId);
  const defOpt = product.units.find((u) => u.unitId === product.defaultSaleUnitId);
  const factor = Number(unitOpt?.factorToBase ?? 1);
  const defFactor = Number(defOpt?.factorToBase ?? 1);
  if (unitOpt?.unitSellingPrice) {
    return {
      unitPrice: unitOpt.unitSellingPrice,
      factorToBase: unitOpt.factorToBase,
    };
  }
  const scaled = (Number(product.sellingPrice) / (defFactor || 1)) * factor;
  return {
    unitPrice: scaled.toFixed(2),
    factorToBase: unitOpt?.factorToBase ?? "1.000000",
  };
}

export function PosCounter({
  products,
  initialCustomers,
  initialHeldBills,
  initialResumeSale,
  gstRegistrationType,
  canOverrideCredit,
  allowNegativeStock,
}: {
  products: PosProductCatalogItem[];
  initialCustomers: PosCustomerOption[];
  initialHeldBills: HeldSaleSummary[];
  initialResumeSale?: HeldSaleSummary | null;
  gstRegistrationType: "UNREGISTERED" | "COMPOSITION" | "REGULAR";
  canOverrideCredit: boolean;
  allowNegativeStock: boolean;
}) {
  const { t } = useLocale();
  const { toast } = useToast();
  const router = useRouter();

  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const productMap = React.useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const [customers, setCustomers] = React.useState(initialCustomers);
  const [heldBills, setHeldBills] = React.useState(initialHeldBills);
  const [activeHeldSaleId, setActiveHeldSaleId] = React.useState<string | null>(
    initialResumeSale?.id ?? null,
  );
  const [searchQuery, setSearchQuery] = React.useState("");
  const [mobileTab, setMobileTab] = React.useState<"ITEMS" | "CART">("ITEMS");
  const [customerId, setCustomerId] = React.useState<string>(
    initialResumeSale?.customerId ?? "",
  );
  const [billDiscount, setBillDiscount] = React.useState("0.00");

  const [cart, setCart] = React.useState<CartRow[]>(() => {
    if (!initialResumeSale) return [];
    return initialResumeSale.items
      .map((it) => {
        const prod = products.find((p) => p.id === it.productId);
        if (!prod) return null;
        const unitOpt = prod.units.find((u) => u.unitId === it.unitId);
        return {
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          unitId: it.unitId,
          unitQty: String(Number(it.unitQty)),
          unitPrice: it.unitPrice,
          lineDiscountAmount: it.lineDiscountAmount,
          taxMode: prod.taxMode,
          gstRate: prod.gstRate,
          factorToBase: unitOpt?.factorToBase ?? "1.000000",
          units: prod.units,
        };
      })
      .filter((r): r is CartRow => r !== null);
  });

  // Modals
  const [checkoutOpen, setCheckoutOpen] = React.useState(false);
  const [heldDrawerOpen, setHeldDrawerOpen] = React.useState(false);
  const [newCustomerOpen, setNewCustomerOpen] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [holding, setHolding] = React.useState(false);

  // Payment Drawer state
  const [cashAmt, setCashAmt] = React.useState("");
  const [upiAmt, setUpiAmt] = React.useState("");
  const [upiRef, setUpiRef] = React.useState("");
  const [cardAmt, setCardAmt] = React.useState("");
  const [udhaarAmt, setUdhaarAmt] = React.useState("");
  const [cashReceivedInput, setCashReceivedInput] = React.useState("");
  const [overrideCredit, setOverrideCredit] = React.useState(false);
  const [submittingSale, setSubmittingSale] = React.useState(false);
  const checkoutIdempRef = React.useRef<string>(crypto.randomUUID());
  const wedgeBufferRef = React.useRef<{ code: string; lastTime: number }>({
    code: "",
    lastTime: 0,
  });

  // New Customer Inline state
  const [newCustName, setNewCustName] = React.useState("");
  const [newCustPhone, setNewCustPhone] = React.useState("");
  const [newCustLimit, setNewCustLimit] = React.useState("");
  const [savingCust, setSavingCust] = React.useState(false);

  // Offline POS Queue & Weighing Scale state
  const isOnline = React.useSyncExternalStore(
    React.useCallback((cb: () => void) => {
      window.addEventListener("online", cb);
      window.addEventListener("offline", cb);
      return () => {
        window.removeEventListener("online", cb);
        window.removeEventListener("offline", cb);
      };
    }, []),
    () => navigator.onLine,
    () => true,
  );
  const [offlineRecords, setOfflineRecords] = React.useState<OfflineQueuedSale[]>([]);
  const [offlineDrawerOpen, setOfflineDrawerOpen] = React.useState(false);
  const [voiceOpen, setVoiceOpen] = React.useState(false);
  const [posBarcodeScannerOpen, setPosBarcodeScannerOpen] = React.useState(false);
  const [syncingOffline, setSyncingOffline] = React.useState(false);
  const [scaleTargetIdx, setScaleTargetIdx] = React.useState<number | null>(null);
  const [scaleFrameInput, setScaleFrameInput] = React.useState("ST,GS,+  1.250 kg");
  const [readingScalePort, setReadingScalePort] = React.useState(false);

  const runOfflineSync = React.useCallback(async () => {
    setSyncingOffline(true);
    try {
      const res = await syncOfflineSalesQueue();
      setOfflineRecords(res.records);
      if (res.syncedCount > 0 || res.conflictCount > 0) {
        toast({
          title: `Offline sync: ${res.syncedCount} synced, ${res.conflictCount} conflict(s)`,
          description:
            res.conflictCount > 0
              ? "Open Sync Queue to resolve conflicted bills."
              : "All queued bills recorded cleanly.",
          variant: res.conflictCount > 0 ? "destructive" : "default",
        });
        router.refresh();
      }
    } finally {
      setSyncingOffline(false);
    }
  }, [router, toast]);

  React.useEffect(() => {
    void saveCatalogSnapshot(products).catch(() => undefined);
    void listOfflineSales().then(setOfflineRecords).catch(() => undefined);

    if (typeof window !== "undefined") {
      const handleOnline = () => {
        void runOfflineSync();
      };
      window.addEventListener("online", handleOnline);
      return () => {
        window.removeEventListener("online", handleOnline);
      };
    }
  }, [products, runOfflineSync]);

  // Persist local draft cleanly
  React.useEffect(() => {
    try {
      if (cart.length > 0 && !activeHeldSaleId) {
        window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ cart, customerId }));
      } else if (cart.length === 0) {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [cart, customerId, activeHeldSaleId]);

  const addProductToCart = React.useCallback(
    (product: PosProductCatalogItem, unitIdOverride?: string, qtyAdd = 1) => {
      const targetUnitId = unitIdOverride ?? product.defaultSaleUnitId;
      const { unitPrice, factorToBase } = resolveUnitRate(product, targetUnitId);

      setCart((prev) => {
        const existingIdx = prev.findIndex(
          (r) => r.productId === product.id && r.unitId === targetUnitId,
        );
        if (existingIdx >= 0) {
          return prev.map((row, idx) =>
            idx === existingIdx
              ? { ...row, unitQty: String(Number(row.unitQty || 0) + qtyAdd) }
              : row,
          );
        }
        return [
          ...prev,
          {
            productId: product.id,
            productName: product.name,
            sku: product.sku,
            unitId: targetUnitId,
            unitQty: String(qtyAdd),
            unitPrice,
            lineDiscountAmount: "0.00",
            taxMode: product.taxMode,
            gstRate: product.gstRate,
            factorToBase,
            units: product.units,
          },
        ];
      });
    },
    [],
  );

  // Exact pricing preview powered by pricing.ts
  const pricing = React.useMemo(() => {
    if (cart.length === 0) {
      return null;
    }
    try {
      return computePosSaleTotals({
        gstRegistrationType,
        billDiscountAmount: billDiscount || "0.00",
        lines: cart.map((c) => ({
          unitQty: Number(c.unitQty) > 0 ? c.unitQty : "0.001",
          conversionFactor: c.factorToBase,
          unitPrice: c.unitPrice,
          lineDiscountAmount: c.lineDiscountAmount || "0.00",
          taxMode: c.taxMode,
          gstRate: c.gstRate,
        })),
      });
    } catch {
      return null;
    }
  }, [cart, billDiscount, gstRegistrationType]);

  const grandTotalNum = pricing ? Number(formatFixedMoney(pricing.grandTotal)) : 0;

  const openCheckoutModal = React.useCallback(() => {
    if (cart.length === 0 || !pricing) return;
    checkoutIdempRef.current = crypto.randomUUID();
    const totalStr = formatFixedMoney(pricing.grandTotal);
    setCashAmt(totalStr);
    setCashReceivedInput(totalStr);
    setUpiAmt("");
    setUpiRef("");
    setCardAmt("");
    setUdhaarAmt("");
    setOverrideCredit(false);
    setErrorMsg(null);
    setCheckoutOpen(true);
  }, [cart.length, pricing]);

  const handleHoldBill = React.useCallback(async () => {
    if (cart.length === 0) return;
    setHolding(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/v1/sales", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          action: "HOLD",
          customerId: customerId || null,
          billDiscountAmount: billDiscount || "0.00",
          items: cart.map((c) => ({
            productId: c.productId,
            unitId: c.unitId,
            unitQty: c.unitQty,
            unitPrice: c.unitPrice,
            lineDiscountAmount: c.lineDiscountAmount || "0.00",
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to hold bill");
        return;
      }

      const selectedCust = customers.find((cu) => cu.id === customerId);
      setHeldBills((prev) => [
        {
          id: json.data.id,
          saleDate: json.data.saleDate,
          customerId: customerId || null,
          customerName: selectedCust?.name ?? null,
          grandTotal: json.data.grandTotal,
          items: cart.map((c) => ({
            productId: c.productId,
            unitId: c.unitId,
            unitQty: c.unitQty,
            unitPrice: c.unitPrice,
            lineDiscountAmount: c.lineDiscountAmount || "0.00",
          })),
        },
        ...prev,
      ]);

      setCart([]);
      setCustomerId("");
      setBillDiscount("0.00");
      setActiveHeldSaleId(null);
      toast({ title: "Bill held", description: `₹${json.data.grandTotal} saved to Held Bills.` });
    } finally {
      setHolding(false);
    }
  }, [cart, customerId, billDiscount, customers, toast]);

  const lookupAndAddScanCode = React.useCallback(
    async (rawCode: string) => {
      const q = rawCode.trim();
      if (!q) return;
      const ql = q.toLowerCase();

      // Instant local barcode / SKU match first so USB scanner gun feels zero-latency
      const localFound = products.find(
        (p) => (p.barcode && p.barcode.toLowerCase() === ql) || p.sku.toLowerCase() === ql,
      );
      if (localFound) {
        addProductToCart(localFound, localFound.defaultSaleUnitId);
        setSearchQuery("");
        toast({
          title: "Added to Bill",
          description: `${localFound.name} (₹${localFound.sellingPrice})`,
        });
        return;
      }

      try {
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          throw new Error("Offline");
        }
        const res = await fetch(`/api/v1/products/lookup?q=${encodeURIComponent(q)}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (json.ok && json.data?.items?.length > 0) {
          const matched = json.data.items[0];
          const localProd = productMap.get(matched.id);
          if (localProd) {
            addProductToCart(localProd, matched.matchedUnitId);
            setSearchQuery("");
            toast({
              title: "Added to Bill",
              description: `${localProd.name} (₹${localProd.sellingPrice})`,
            });
            return;
          }
        }
        toast({
          title: `No item matched barcode "${q}"`,
          description: "Check catalog or add product in Items.",
          variant: "destructive",
        });
      } catch {
        // Offline / network fallback via cached IndexedDB catalog snapshot
        const snapshot = await loadCatalogSnapshot().catch(() => products);
        const found = snapshot.find(
          (p) =>
            (p.barcode && p.barcode.toLowerCase() === ql) ||
            p.sku.toLowerCase() === ql ||
            p.name.toLowerCase().includes(ql),
        );
        if (found) {
          addProductToCart(found);
          setSearchQuery("");
          toast({
            title: "Added to Bill",
            description: `${found.name} (₹${found.sellingPrice})`,
          });
        }
      }
    },
    [products, productMap, addProductToCart, toast],
  );

  // Global keyboard shortcuts (F2 search, F4 hold, F9 checkout) + always-on USB/Bluetooth barcode gun listener
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (e.key === "F4") {
        e.preventDefault();
        void handleHoldBill();
        return;
      }
      if (e.key === "F9") {
        e.preventDefault();
        openCheckoutModal();
        return;
      }

      if (
        checkoutOpen ||
        heldDrawerOpen ||
        newCustomerOpen ||
        posBarcodeScannerOpen ||
        voiceOpen ||
        scaleTargetIdx !== null
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }

      const step = advanceWedgeScannerBuffer({
        currentBuffer: wedgeBufferRef.current.code,
        lastKeyTimeMs: wedgeBufferRef.current.lastTime,
        nowMs: Date.now(),
        key: e.key,
        hasModifier: e.ctrlKey || e.altKey || e.metaKey,
      });
      wedgeBufferRef.current = { code: step.nextBuffer, lastTime: step.nextTimeMs };
      if (step.scannedCode) {
        e.preventDefault();
        void lookupAndAddScanCode(step.scannedCode);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleHoldBill,
    openCheckoutModal,
    lookupAndAddScanCode,
    checkoutOpen,
    heldDrawerOpen,
    newCustomerOpen,
    posBarcodeScannerOpen,
    voiceOpen,
    scaleTargetIdx,
  ]);

  const filteredProducts = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return products.slice(0, 24);
    const tokens = q.split(/\s+/).filter(Boolean);
    return products
      .filter((p) => {
        const haystack = [
          p.name,
          p.searchAliases ?? "",
          p.brand ?? "",
          p.sku,
          p.barcode ?? "",
        ]
          .join(" ")
          .toLowerCase();
        return tokens.every((tok) => haystack.includes(tok));
      })
      .slice(0, 24);
  }, [products, searchQuery]);

  const handleBarcodeOrEnter = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    const ql = q.toLowerCase();
    const exactCodeMatch = products.find(
      (p) => (p.barcode && p.barcode.toLowerCase() === ql) || p.sku.toLowerCase() === ql,
    );
    if (exactCodeMatch || /^\d{4,}$/.test(q)) {
      await lookupAndAddScanCode(q);
      return;
    }
    const onlyMatch = filteredProducts[0];
    if (filteredProducts.length === 1 && onlyMatch) {
      addProductToCart(onlyMatch);
      setSearchQuery("");
      return;
    }
    await lookupAndAddScanCode(q);
  };

  const handleCompleteSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pricing) return;
    setSubmittingSale(true);
    setErrorMsg(null);

    const payments: Array<{
      paymentMethod: "CASH" | "UPI" | "CARD";
      amount: string;
      referenceNumber?: string | null;
    }> = [];

    if (Number(cashAmt || 0) > 0) {
      payments.push({ paymentMethod: "CASH", amount: Number(cashAmt).toFixed(2) });
    }
    if (Number(upiAmt || 0) > 0) {
      payments.push({
        paymentMethod: "UPI",
        amount: Number(upiAmt).toFixed(2),
        referenceNumber: upiRef.trim() || null,
      });
    }
    if (Number(cardAmt || 0) > 0) {
      payments.push({ paymentMethod: "CARD", amount: Number(cardAmt).toFixed(2) });
    }
    const creditStr = Number(udhaarAmt || 0) > 0 ? Number(udhaarAmt).toFixed(2) : "0.00";

    const payload = {
      ...(activeHeldSaleId ? {} : { action: "COMPLETE" as const }),
      customerId: customerId || null,
      overrideCreditLimit: overrideCredit,
      billDiscountAmount: billDiscount || "0.00",
      items: cart.map((c) => ({
        productId: c.productId,
        unitId: c.unitId,
        unitQty: c.unitQty,
        unitPrice: c.unitPrice,
        lineDiscountAmount: c.lineDiscountAmount || "0.00",
      })),
      payments,
      creditAmount: creditStr,
    };

    const queueOfflineBill = async () => {
      if (activeHeldSaleId) {
        setErrorMsg("Held server bills cannot be settled while offline. Wait for network or start a fresh cart.");
        return;
      }
      const selectedCust = customers.find((c) => c.id === customerId) ?? null;
      await enqueueOfflineSale({
        idempotencyKey: checkoutIdempRef.current,
        customerName: selectedCust?.name ?? null,
        grandTotal: formatFixedMoney(pricing.grandTotal),
        payload: {
          ...payload,
          action: "COMPLETE",
        },
      });
      setOfflineRecords(await listOfflineSales());
      setCart([]);
      setBillDiscount("0.00");
      setCustomerId("");
      setCheckoutOpen(false);
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      toast({
        title: "Saved offline (Pending Sync)",
        description: `₹${formatFixedMoney(pricing.grandTotal)} queued in IndexedDB. Invoice number will issue upon sync.`,
      });
    };

    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await queueOfflineBill();
        return;
      }

      const endpoint = activeHeldSaleId
        ? `/api/v1/sales/${activeHeldSaleId}/complete`
        : "/api/v1/sales";

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": checkoutIdempRef.current,
        },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Checkout failed");
        setSubmittingSale(false);
        return;
      }

      if (activeHeldSaleId) {
        setHeldBills((prev) => prev.filter((b) => b.id !== activeHeldSaleId));
      }
      setCart([]);
      setBillDiscount("0.00");
      setCustomerId("");
      setActiveHeldSaleId(null);
      setCheckoutOpen(false);
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);

      toast({
        title: "Sale completed",
        description: `Invoice ${json.data.invoiceNumber} — ₹${json.data.grandTotal}${formatAutoWhatsAppSuffix(json.data.whatsappAuto)}`,
      });
      router.push(`/sales/${json.data.id}`);
    } catch {
      await queueOfflineBill();
    } finally {
      setSubmittingSale(false);
    }
  };

  const handleResumeHeld = (held: HeldSaleSummary) => {
    const rows: CartRow[] = held.items
      .map((it) => {
        const prod = productMap.get(it.productId);
        if (!prod) return null;
        const unitOpt = prod.units.find((u) => u.unitId === it.unitId);
        return {
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          unitId: it.unitId,
          unitQty: String(Number(it.unitQty)),
          unitPrice: it.unitPrice,
          lineDiscountAmount: it.lineDiscountAmount,
          taxMode: prod.taxMode,
          gstRate: prod.gstRate,
          factorToBase: unitOpt?.factorToBase ?? "1.000000",
          units: prod.units,
        };
      })
      .filter((r): r is CartRow => r !== null);

    setCart(rows);
    setCustomerId(held.customerId ?? "");
    setActiveHeldSaleId(held.id);
    setHeldDrawerOpen(false);
  };

  const handleDiscardHeld = async (heldId: string) => {
    const res = await fetch(`/api/v1/sales/${heldId}/hold`, { method: "DELETE" });
    if (res.ok) {
      setHeldBills((prev) => prev.filter((h) => h.id !== heldId));
      if (activeHeldSaleId === heldId) {
        setActiveHeldSaleId(null);
        setCart([]);
      }
      toast({ title: "Held bill discarded" });
    }
  };

  const handleCreateQuickCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCust(true);
    try {
      const res = await fetch("/api/v1/customers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          name: newCustName.trim(),
          phone: newCustPhone.trim() || null,
          creditLimit: newCustLimit.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Could not add customer",
          description: json?.error?.message || "Check fields",
          variant: "destructive",
        });
        return;
      }
      const created: PosCustomerOption = {
        id: json.data.id,
        name: json.data.name,
        phone: json.data.phone,
        creditLimit: json.data.creditLimit,
        currentBalance: json.data.currentBalance,
      };
      setCustomers((prev) => [created, ...prev]);
      setCustomerId(created.id);
      setNewCustName("");
      setNewCustPhone("");
      setNewCustLimit("");
      setNewCustomerOpen(false);
    } finally {
      setSavingCust(false);
    }
  };

  const selectedCustomer = customers.find((c) => c.id === customerId);
  const cashChangeReturn = Math.max(0, Number(cashReceivedInput || 0) - Number(cashAmt || 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold text-primary">{t.pos.title}</h1>
          {activeHeldSaleId ? (
            <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">
              Resuming Held Bill
            </Badge>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={voiceOpen ? "default" : "outline"}
            size="sm"
            onClick={() => setVoiceOpen((v) => !v)}
            className={voiceOpen ? "bg-[#16B8A6] text-white hover:bg-[#13a090]" : "border-[#16B8A6]/40 text-navy"}
          >
            <Mic className="mr-1.5 h-3.5 w-3.5" />
            Kirana Voice
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOfflineDrawerOpen(true)}
            className={!isOnline ? "border-amber-400 bg-amber-50 text-amber-900" : ""}
          >
            {isOnline ? (
              <Wifi className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <CloudOff className="mr-1.5 h-3.5 w-3.5 text-amber-600" />
            )}
            Sync Queue ({offlineRecords.filter((r) => r.status !== "SYNCED").length})
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setHeldDrawerOpen(true)}
          >
            <Clock className="mr-1.5 h-4 w-4" />
            {t.pos.heldBills} ({heldBills.length})
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/sales">Sales History</Link>
          </Button>
        </div>
      </div>

      {voiceOpen ? (
        <KiranaVoiceAssistant
          mode="pos"
          onAddItemsToPosCart={(items, voiceCustomerId) => {
            for (const it of items) {
              const prod = productMap.get(it.productId);
              if (prod) {
                addProductToCart(prod, it.unitId, it.qty);
              }
            }
            if (voiceCustomerId) {
              setCustomerId(voiceCustomerId);
            }
            toast({
              title: "Added from Kirana Voice",
              description: `${items.length} item line(s) added to active POS cart.`,
            });
          }}
        />
      ) : null}

      {/* Mobile Items / Bill Tab Switcher */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-white p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab("ITEMS")}
          className={`h-10 rounded-lg text-xs font-bold transition ${
            mobileTab === "ITEMS"
              ? "bg-[#172B4D] text-white"
              : "text-[#172B4D] hover:bg-[#F4F7FA]"
          }`}
        >
          Items ({filteredProducts.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("CART")}
          className={`h-10 rounded-lg text-xs font-bold transition ${
            mobileTab === "CART"
              ? "bg-[#16B8A6] text-white"
              : "text-[#172B4D] hover:bg-[#F4F7FA]"
          }`}
        >
          Bill ({cart.length}
          {pricing ? ` · ₹${pricing.grandTotal}` : ""})
        </button>
      </div>

      {/* Main Split Screen: Left Catalog/Scan | Right Cart */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Pane (7 cols) */}
        <div
          className={
            mobileTab === "ITEMS"
              ? "min-w-0 space-y-4 lg:col-span-7"
              : "hidden min-w-0 space-y-4 lg:col-span-7 lg:block"
          }
        >
          <Card>
            <CardContent className="p-3">
              <form onSubmit={handleBarcodeOrEnter} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    ref={searchInputRef}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t.pos.searchPlaceholder}
                    className="h-10 pl-9"
                    autoFocus
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPosBarcodeScannerOpen(true)}
                  title="Scan Barcode via Camera or USB Scanner"
                  className="h-10 shrink-0 border-[#16B8A6]/40 text-navy"
                >
                  <ScanBarcode className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
                  Scan
                </Button>
              </form>
              {searchQuery.trim().length > 0 ? (
                <div
                  aria-label="POS search suggestions"
                  className="mt-2.5 rounded-lg border border-[#16B8A6]/50 bg-[#F4F7FA] p-2"
                >
                  <div className="mb-1.5 flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[#172B4D]">
                      Suggestions ({filteredProducts.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="text-[11px] font-semibold text-slate-500 hover:text-[#172B4D]"
                    >
                      Clear
                    </button>
                  </div>
                  {filteredProducts.length === 0 ? (
                    <div className="rounded bg-white px-3 py-2 text-center text-xs text-slate-500">
                      No items found matching &quot;{searchQuery.trim()}&quot;.
                    </div>
                  ) : (
                    <div className="grid max-h-[200px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                      {filteredProducts.slice(0, 10).map((p) => {
                        const qtyNum = Number(p.onHandQty);
                        const outOfStock = !allowNegativeStock && qtyNum <= 0;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            disabled={outOfStock}
                            onClick={() => {
                              addProductToCart(p);
                              setSearchQuery("");
                            }}
                            className="flex items-center justify-between rounded border border-slate-200 bg-white px-2.5 py-2 text-left transition hover:border-[#16B8A6] hover:bg-[#16B8A6]/5 disabled:opacity-50"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="truncate text-sm font-semibold text-primary">
                                {p.name}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                {p.sku} · Stock: {p.onHandQty} {p.baseUnitSymbol}
                              </div>
                            </div>
                            <span className="shrink-0 text-xs font-bold tabular-nums text-primary">
                              <MoneyDisplay amount={p.sellingPrice} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {filteredProducts.map((p) => {
              const qtyNum = Number(p.onHandQty);
              const outOfStock = !allowNegativeStock && qtyNum <= 0;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProductToCart(p)}
                  className="flex flex-col justify-between rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-accent hover:bg-accent/5 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <div>
                    <div className="line-clamp-2 text-sm font-semibold text-primary">
                      {p.name}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      Stock: {p.onHandQty} {p.baseUnitSymbol}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-sm font-bold tabular-nums text-primary">
                      <MoneyDisplay amount={p.sellingPrice} />
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      MRP ₹{p.mrp}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Pane (5 cols): Active Cart & Totals */}
        <div
          className={
            mobileTab === "CART"
              ? "min-w-0 space-y-3 lg:col-span-5"
              : "hidden min-w-0 space-y-3 lg:col-span-5 lg:block"
          }
        >
          <Card>
            <CardContent className="space-y-3 p-4">
              {/* Customer Bar */}
              <div className="flex min-w-0 items-center gap-2">
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="h-10 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="">{t.pos.walkInCustomer}</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.phone ? ` (${c.phone})` : ""}
                      {Number(c.currentBalance) > 0 ? ` — Due ₹${c.currentBalance}` : ""}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setNewCustomerOpen(true)}
                  className="shrink-0"
                >
                  <UserPlus className="mr-1 h-4 w-4" />
                  {t.pos.newCustomerBtn}
                </Button>
              </div>

              {selectedCustomer ? (
                <div className="flex items-center justify-between rounded bg-muted/60 px-3 py-1.5 text-xs text-primary">
                  <span>Udhaar Balance: ₹{selectedCustomer.currentBalance}</span>
                  <span>
                    Limit:{" "}
                    {selectedCustomer.creditLimit !== null
                      ? `₹${selectedCustomer.creditLimit}`
                      : "Unlimited"}
                  </span>
                </div>
              ) : null}

              {/* Cart Rows */}
              <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {cart.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center text-sm text-muted-foreground">
                    <ShoppingCart className="mb-2 h-8 w-8 opacity-40" />
                    Scan a barcode or tap an item on the left to add it to the bill.
                  </div>
                ) : (
                  cart.map((row, idx) => {
                    const lineNet = Math.max(
                      0,
                      Number(row.unitQty || 0) * Number(row.unitPrice || 0) -
                        Number(row.lineDiscountAmount || 0),
                    );
                    return (
                      <div
                        key={`${row.productId}-${row.unitId}`}
                        className="rounded-md border border-border p-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-sm font-medium text-primary">{row.productName}</div>
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove item"
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <select
                            value={row.unitId}
                            onChange={(e) => {
                              const nextUnitId = e.target.value;
                              const prod = productMap.get(row.productId);
                              if (!prod) return;
                              const { unitPrice, factorToBase } = resolveUnitRate(
                                prod,
                                nextUnitId,
                              );
                              setCart((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, unitId: nextUnitId, unitPrice, factorToBase }
                                    : r,
                                ),
                              );
                            }}
                            className="h-8 rounded border border-input bg-card px-2 text-xs"
                          >
                            {row.units.map((u) => (
                              <option key={u.unitId} value={u.unitId}>
                                {u.symbol}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 w-8 p-0"
                              onClick={() => {
                                const next = Math.max(0.001, Number(row.unitQty || 1) - 1);
                                setCart((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, unitQty: String(next) } : r,
                                  ),
                                );
                              }}
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </Button>
                            <Input
                              type="number"
                              step="0.001"
                              min="0.001"
                              value={row.unitQty}
                              onChange={(e) =>
                                setCart((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, unitQty: e.target.value } : r,
                                  ),
                                )
                              }
                              className="h-8 w-16 px-1 text-center text-xs tabular-nums"
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 w-8 p-0"
                              onClick={() => {
                                const next = Number(row.unitQty || 0) + 1;
                                setCart((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, unitQty: String(next) } : r,
                                  ),
                                );
                              }}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </Button>
                            {(() => {
                              const currentUnit = row.units.find((u) => u.unitId === row.unitId);
                              if (!currentUnit || !isWeightBasedUnitSymbol(currentUnit.symbol)) {
                                return null;
                              }
                              return (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  title="Read weight from Serial Weighing Scale"
                                  onClick={() => setScaleTargetIdx(idx)}
                                  className="h-8 px-1.5 text-[#16B8A6]"
                                >
                                  <Scale className="h-3.5 w-3.5" />
                                </Button>
                              );
                            })()}
                          </div>

                          <div className="text-right">
                            <div className="text-xs text-muted-foreground">
                              @ ₹{row.unitPrice}
                            </div>
                            <div className="text-sm font-bold tabular-nums text-primary">
                              <MoneyDisplay amount={lineNet.toFixed(2)} />
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Totals Footer */}
              <div className="space-y-2 border-t border-border pt-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">{t.pos.billDiscount}</span>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={billDiscount}
                    onChange={(e) => setBillDiscount(e.target.value)}
                    className="h-8 w-28 text-right tabular-nums"
                  />
                </div>

                {pricing ? (
                  <>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>{t.pos.subtotal} (Taxable):</span>
                      <span className="tabular-nums">
                        <MoneyDisplay amount={formatFixedMoney(pricing.taxableAmount)} />
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>
                        {t.pos.gstIncluded} ({gstRegistrationType}):
                      </span>
                      <span className="tabular-nums">
                        <MoneyDisplay amount={formatFixedMoney(pricing.taxAmount)} />
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-border pt-2 text-lg font-bold text-primary">
                      <span>{t.pos.grandTotal}</span>
                      <span className="tabular-nums">
                        <MoneyDisplay amount={formatFixedMoney(pricing.grandTotal)} />
                      </span>
                    </div>
                  </>
                ) : null}

                {errorMsg ? (
                  <div className="rounded bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    {errorMsg}
                  </div>
                ) : null}

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={cart.length === 0 || holding}
                    onClick={() => void handleHoldBill()}
                  >
                    <PauseCircle className="mr-1 h-4 w-4" />
                    {t.pos.holdBill}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={cart.length === 0}
                    onClick={() => {
                      setCart([]);
                      setBillDiscount("0.00");
                      setActiveHeldSaleId(null);
                    }}
                  >
                    {t.pos.clearCart}
                  </Button>
                  <Button
                    type="button"
                    disabled={cart.length === 0 || !pricing}
                    onClick={openCheckoutModal}
                    className="bg-accent text-accent-foreground hover:bg-accent/90"
                  >
                    <CreditCard className="mr-1 h-4 w-4" />
                    {t.pos.collectPay}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Checkout Split Payment Modal */}
      <Dialog open={checkoutOpen} onOpenChange={setCheckoutOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">
              Collect Payment — ₹{grandTotalNum.toFixed(2)}
            </DialogTitle>
            <DialogDescription>
              Split payment across Cash, UPI, Card, or Customer Udhaar.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCompleteSale} className="space-y-3">
            {errorMsg ? (
              <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {errorMsg}
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const s = grandTotalNum.toFixed(2);
                  setCashAmt(s);
                  setCashReceivedInput(s);
                  setUpiAmt("");
                  setCardAmt("");
                  setUdhaarAmt("");
                }}
              >
                {t.pos.exactCash}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setCashAmt("");
                  setCashReceivedInput("");
                  setUpiAmt(grandTotalNum.toFixed(2));
                  setCardAmt("");
                  setUdhaarAmt("");
                }}
              >
                {t.pos.exactUpi}
              </Button>
              {customerId ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setCashAmt("");
                    setCashReceivedInput("");
                    setUpiAmt("");
                    setCardAmt("");
                    setUdhaarAmt(grandTotalNum.toFixed(2));
                  }}
                >
                  {t.pos.fullUdhaar}
                </Button>
              ) : null}
              {customerId &&
              grandTotalNum - (Number(cashAmt || 0) + Number(upiAmt || 0) + Number(cardAmt || 0)) >
                0.009 &&
              Number(cashAmt || 0) + Number(upiAmt || 0) + Number(cardAmt || 0) > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="border-accent text-accent hover:bg-accent/10"
                  onClick={() => {
                    const paidNow =
                      Number(cashAmt || 0) + Number(upiAmt || 0) + Number(cardAmt || 0);
                    const rest = Math.max(0, grandTotalNum - paidNow);
                    setUdhaarAmt(rest.toFixed(2));
                  }}
                >
                  Rest ₹
                  {Math.max(
                    0,
                    grandTotalNum -
                      (Number(cashAmt || 0) + Number(upiAmt || 0) + Number(cardAmt || 0)),
                  ).toFixed(2)}{" "}
                  in Khata
                </Button>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-primary">{t.pos.cashReceived}</label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={cashAmt}
                  onChange={(e) => {
                    setCashAmt(e.target.value);
                    setCashReceivedInput(e.target.value);
                  }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-primary">Cash Tendered (Change)</label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={cashReceivedInput}
                  onChange={(e) => setCashReceivedInput(e.target.value)}
                />
              </div>
            </div>

            {cashChangeReturn > 0 ? (
              <div className="rounded bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-800">
                {t.pos.changeToReturn}: ₹{cashChangeReturn.toFixed(2)}
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-primary">{t.pos.upiAmount}</label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={upiAmt}
                  onChange={(e) => setUpiAmt(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-primary">UTR Reference</label>
                <Input
                  value={upiRef}
                  onChange={(e) => setUpiRef(e.target.value)}
                  placeholder="Optional UTR"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-primary">{t.pos.cardAmount}</label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={cardAmt}
                  onChange={(e) => setCardAmt(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-primary">{t.pos.udhaarAmount}</label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={!customerId}
                  value={udhaarAmt}
                  onChange={(e) => setUdhaarAmt(e.target.value)}
                />
              </div>
            </div>

            <div className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground flex items-center justify-between">
              <span>
                Paid Now: ₹
                {(Number(cashAmt || 0) + Number(upiAmt || 0) + Number(cardAmt || 0)).toFixed(2)}
                {Number(udhaarAmt || 0) > 0
                  ? ` · Khata: ₹${Number(udhaarAmt || 0).toFixed(2)}`
                  : ""}
              </span>
              <span className="font-semibold text-primary">
                Allocated: ₹
                {(
                  Number(cashAmt || 0) +
                  Number(upiAmt || 0) +
                  Number(cardAmt || 0) +
                  Number(udhaarAmt || 0)
                ).toFixed(2)}{" "}
                / ₹{grandTotalNum.toFixed(2)}
              </span>
            </div>

            {canOverrideCredit && Number(udhaarAmt || 0) > 0 ? (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-primary">
                <input
                  type="checkbox"
                  checked={overrideCredit}
                  onChange={(e) => setOverrideCredit(e.target.checked)}
                  className="h-4 w-4 accent-[#16B8A6]"
                />
                Override Credit Limit if exceeded (Audited)
              </label>
            ) : null}

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCheckoutOpen(false)}
                disabled={submittingSale}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submittingSale}
                className="bg-accent text-accent-foreground hover:bg-accent/90"
              >
                {submittingSale ? "Completing..." : "Complete & Print"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Held Bills Drawer/Dialog */}
      <Dialog open={heldDrawerOpen} onOpenChange={setHeldDrawerOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">{t.pos.heldBills}</DialogTitle>
            <DialogDescription>Resume or discard paused bills.</DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {heldBills.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No held bills.</p>
            ) : (
              heldBills.map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between rounded border border-border p-3"
                >
                  <div>
                    <div className="text-sm font-semibold text-primary">
                      {h.customerName || t.pos.walkInCustomer}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {h.items.length} item(s) · ₹{h.grandTotal}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleDiscardHeld(h.id)}
                    >
                      Discard
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="bg-accent text-accent-foreground hover:bg-accent/90"
                      onClick={() => handleResumeHeld(h)}
                    >
                      Resume
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Quick Inline Customer Dialog */}
      <Dialog open={newCustomerOpen} onOpenChange={setNewCustomerOpen}>
        <DialogContent className="max-w-sm bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">Quick Add Customer</DialogTitle>
            <DialogDescription>Add customer for Udhaar tracking.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateQuickCustomer} className="space-y-3">
            <Input
              value={newCustName}
              onChange={(e) => setNewCustName(e.target.value)}
              placeholder="Customer Name *"
              required
            />
            <Input
              value={newCustPhone}
              onChange={(e) => setNewCustPhone(e.target.value)}
              placeholder="Phone (Optional)"
            />
            <Input
              type="number"
              step="0.01"
              min="0"
              value={newCustLimit}
              onChange={(e) => setNewCustLimit(e.target.value)}
              placeholder="Credit Limit ₹ (Blank = Unlimited)"
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setNewCustomerOpen(false)}
                disabled={savingCust}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={savingCust}
                className="bg-accent text-accent-foreground hover:bg-accent/90"
              >
                {savingCust ? "Saving..." : "Add Customer"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <OfflineQueueDrawer
        open={offlineDrawerOpen}
        onOpenChange={setOfflineDrawerOpen}
        isOnline={isOnline}
        syncing={syncingOffline}
        records={offlineRecords}
        onSyncNow={() => void runOfflineSync()}
        onLoadConflictToCart={(rec) => {
          const rows: CartRow[] = rec.payload.items
            .map((it) => {
              const prod = productMap.get(it.productId);
              if (!prod) return null;
              const unitOpt = prod.units.find((u) => u.unitId === it.unitId);
              return {
                productId: prod.id,
                productName: prod.name,
                sku: prod.sku,
                unitId: it.unitId,
                unitQty: it.unitQty,
                unitPrice: it.unitPrice,
                lineDiscountAmount: it.lineDiscountAmount,
                taxMode: prod.taxMode,
                gstRate: prod.gstRate,
                factorToBase: unitOpt?.factorToBase ?? "1.000000",
                units: prod.units,
              };
            })
            .filter((r): r is CartRow => r !== null);
          setCart(rows);
          setCustomerId(rec.payload.customerId ?? "");
          setBillDiscount(rec.payload.billDiscountAmount);
          void removeOfflineSale(rec.localId).then(() => listOfflineSales().then(setOfflineRecords));
          setOfflineDrawerOpen(false);
          toast({ title: "Loaded offline bill into Cart", description: "Edit items/quantities and re-checkout." });
        }}
        onOverrideCreditRetry={(rec) => {
          void putOfflineSale({
            ...rec,
            status: "PENDING_SYNC",
            idempotencyKey: crypto.randomUUID(),
            conflictCode: null,
            lastError: null,
            payload: { ...rec.payload, overrideCreditLimit: true },
          }).then(() => runOfflineSync());
        }}
        onDiscardRecord={(localId) => {
          void removeOfflineSale(localId).then(() => listOfflineSales().then(setOfflineRecords));
        }}
      />

      {/* Serial / USB Weighing Scale Capture Dialog */}
      <Dialog
        open={scaleTargetIdx !== null}
        onOpenChange={(open) => {
          if (!open) setScaleTargetIdx(null);
        }}
      >
        <DialogContent className="max-w-sm bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-primary">
              <Scale className="h-4 w-4 text-[#16B8A6]" />
              Capture Weighing Scale Reading
            </DialogTitle>
            <DialogDescription>
              Connect an RS-232/USB serial scale (9600 baud) or paste a scale weight frame.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={readingScalePort}
              onClick={async () => {
                const nav = navigator as unknown as {
                  serial?: {
                    requestPort: () => Promise<{
                      open: (opts: { baudRate: number }) => Promise<void>;
                      readable: ReadableStream<Uint8Array> | null;
                      close: () => Promise<void>;
                    }>;
                  };
                };
                if (!nav.serial) {
                  toast({
                    title: "Web Serial unavailable",
                    description: "Use Chrome/Edge over HTTPS or localhost, or enter the weight below.",
                    variant: "destructive",
                  });
                  return;
                }
                setReadingScalePort(true);
                try {
                  const port = await nav.serial.requestPort();
                  await port.open({ baudRate: 9600 });
                  const reader = port.readable?.getReader();
                  if (!reader) throw new Error("Scale port is not readable");
                  const decoder = new TextDecoder();
                  let buffer = "";
                  for (let attempt = 0; attempt < 8; attempt++) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    if (buffer.includes("\n")) break;
                  }
                  reader.releaseLock();
                  await port.close();
                  const parsed = parseWeightFrame(buffer);
                  if (parsed) {
                    setScaleFrameInput(buffer.trim());
                  } else {
                    toast({ title: "Unrecognized scale frame", description: buffer.trim(), variant: "destructive" });
                  }
                } catch (err) {
                  toast({
                    title: "Scale read failed",
                    description: err instanceof Error ? err.message : "Could not read serial port",
                    variant: "destructive",
                  });
                } finally {
                  setReadingScalePort(false);
                }
              }}
            >
              {readingScalePort ? "Reading Serial Scale..." : "Read from USB/Serial Scale"}
            </Button>

            <div className="space-y-1">
              <label className="text-xs font-medium text-primary">Scale Frame / Weight (kg or g)</label>
              <Input
                value={scaleFrameInput}
                onChange={(e) => setScaleFrameInput(e.target.value)}
                placeholder="e.g. ST,GS,+  1.250 kg or 500 g"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setScaleTargetIdx(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
                onClick={() => {
                  const parsed = parseWeightFrame(scaleFrameInput);
                  if (!parsed || scaleTargetIdx === null) {
                    toast({ title: "Invalid weight reading", variant: "destructive" });
                    return;
                  }
                  setCart((prev) =>
                    prev.map((row, idx) => {
                      if (idx !== scaleTargetIdx) return row;
                      const unitSym =
                        row.units.find((u) => u.unitId === row.unitId)?.symbol ?? "kg";
                      return {
                        ...row,
                        unitQty: convertScaleKgToUnitQty(parsed.weightKg, unitSym),
                      };
                    }),
                  );
                  setScaleTargetIdx(null);
                }}
              >
                Apply Weight
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Sticky Mobile Cart Jump Bar */}
      {mobileTab === "ITEMS" && cart.length > 0 ? (
        <div className="fixed inset-x-3 bottom-[4.5rem] z-40 flex items-center justify-between gap-3 rounded-xl border border-[#16B8A6] bg-[#172B4D] px-4 py-2.5 text-white shadow-2xl lg:hidden">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-300">{cart.length} item(s) in bill</div>
            <div className="text-lg font-extrabold text-[#16B8A6]">
              <MoneyDisplay amount={pricing?.grandTotal ?? "0.00"} />
            </div>
          </div>
          <Button
            type="button"
            onClick={() => setMobileTab("CART")}
            className="h-10 shrink-0 bg-[#16B8A6] px-4 text-xs font-bold text-white hover:bg-[#13a090]"
          >
            View Bill & Pay
          </Button>
        </div>
      ) : null}

      <BarcodeScannerDialog
        open={posBarcodeScannerOpen}
        onOpenChange={setPosBarcodeScannerOpen}
        title="Scan Item Barcode for POS"
        description="Scan packet or carton barcode via camera or USB scanner to add to active cart."
        onDetected={(code) => void lookupAndAddScanCode(code)}
      />
    </div>
  );
}
