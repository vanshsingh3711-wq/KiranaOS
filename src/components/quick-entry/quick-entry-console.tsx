"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Banknote,
  Barcode,
  BookOpen,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Keyboard,
  Layers,
  MessageCircle,
  Mic,
  Minus,
  PackageCheck,
  PauseCircle,
  Play,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShoppingCart,
  Smartphone,
  Star,
  Trash2,
  Truck,
  UserCheck,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { BarcodeScannerDialog } from "@/components/shared/barcode-scanner-dialog";
import { MoneyDisplay } from "@/components/shared/money-display";
import { WeighSellPanel } from "@/components/quick-entry/weigh-sell-panel";
import { KiranaVoiceAssistant } from "@/components/voice/kirana-voice-assistant";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { computePosSaleTotals } from "@/modules/pos/pricing";
import { formatAutoWhatsAppSuffix } from "@/modules/whatsapp/auto-toast";
import type {
  QuickEntryProduct,
  QuickEntryWorkspaceData,
  QuickHeldBill,
} from "@/modules/quick-entry/quick-entry.queries";
import type { QuickBatchItemResult } from "@/modules/quick-entry/quick-entry.service";
import {
  advanceWedgeScannerBuffer,
  buildInstantOneTapSalePayload,
  computeUdhaarSplit,
} from "@/modules/quick-entry/rush-helpers";
import { formatFixedMoney } from "@/shared/decimal/money";

export type QuickEntryMode =
  | "SALE"
  | "PURCHASE"
  | "EXPENSE"
  | "UDHAAR"
  | "REPAYMENT"
  | "STOCK"
  | "VOICE";

type QuickPayMethod = "CASH" | "UPI" | "CARD";
type QuickStockMovementType =
  | "ADJUSTMENT_IN"
  | "ADJUSTMENT_OUT"
  | "DAMAGE_WRITE_OFF"
  | "EXPIRY_WRITE_OFF";

interface QuickPreferences {
  defaultPaymentMethod: QuickPayMethod;
  instantOneTapSale: boolean;
  defaultExpenseCategoryId: string;
  defaultSupplierId: string;
  defaultStockMovementType: QuickStockMovementType;
  rememberLastContext: boolean;
  lastCustomerId: string;
  lastSupplierId: string;
  pinnedProductIds: string[];
  recentProductIds: string[];
  macroSlots: Record<string, string>;
}

interface QuickCartLine {
  lineKey: string;
  productId: string;
  productName: string;
  unitId: string;
  unitSymbol: string;
  conversionFactor: string;
  qty: number;
  unitPrice: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: string;
  batchNumber: string;
  expiryDate: string;
}

interface QueuedBatchOperation {
  clientOpId: string;
  idempotencyKey: string;
  kind: "SALE" | "PURCHASE" | "EXPENSE" | "REPAYMENT" | "STOCK_ADJUSTMENT";
  customerId?: string;
  label: string;
  amountLabel: string;
  status: "PENDING" | "POSTED" | "FAILED";
  errorMessage?: string;
  payload: Record<string, unknown>;
}

interface SubmissionRecord {
  id: string;
  idempotencyKey: string;
  mode: QuickEntryMode;
  entityType: "SALE" | "PURCHASE" | "EXPENSE" | "CUSTOMER_PAYMENT" | "STOCK_ADJUSTMENT" | "BATCH";
  entityId?: string;
  documentNumber?: string | null;
  customerId?: string;
  customerPhone?: string | null;
  summary: string;
  amountLabel: string;
  status: "PENDING" | "POSTED" | "FAILED" | "REVERSED";
  errorMessage?: string;
  canUndo: boolean;
  createdAt: string;
}

const PREFS_STORAGE_KEY = "kiranaos:quick-entry-prefs:v1";

const PRIMARY_MODES: ReadonlyArray<{
  mode: QuickEntryMode;
  title: string;
  subtitle: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    mode: "SALE",
    title: "Cash / UPI Sale",
    subtitle: "Instant shop bill",
    shortcut: "Alt+1",
    icon: ShoppingCart,
  },
  {
    mode: "UDHAAR",
    title: "Give Udhaar",
    subtitle: "Add to customer khata",
    shortcut: "Alt+4",
    icon: BookOpen,
  },
  {
    mode: "REPAYMENT",
    title: "Collect Udhaar",
    subtitle: "Customer paid cash/UPI",
    shortcut: "Alt+5",
    icon: Banknote,
  },
];

const SECONDARY_MODES: ReadonlyArray<{
  mode: QuickEntryMode;
  title: string;
  subtitle: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    mode: "EXPENSE",
    title: "Shop Expense",
    subtitle: "Tea, rent, transport",
    shortcut: "Alt+3",
    icon: Receipt,
  },
  {
    mode: "PURCHASE",
    title: "Buy Stock",
    subtitle: "Bill from supplier",
    shortcut: "Alt+2",
    icon: Truck,
  },
  {
    mode: "STOCK",
    title: "Fix Stock",
    subtitle: "Damaged or missing",
    shortcut: "Alt+6",
    icon: Boxes,
  },
  {
    mode: "VOICE",
    title: "Speak & Bill",
    subtitle: "Hindi / Marathi voice",
    shortcut: "Alt+7",
    icon: Mic,
  },
];

const ALL_MODES = [...PRIMARY_MODES, ...SECONDARY_MODES];
const MULTIPLIERS = [1, 2, 3, 5, 10] as const;
const EXPENSE_PRESET_AMOUNTS = ["50", "100", "200", "500", "1000", "2000"];
const REPAYMENT_PRESET_AMOUNTS = ["100", "200", "500", "1000", "2000", "5000"];
const MACRO_KEYS = ["F1", "F2", "F3", "F4", "F5", "F6"] as const;

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `qe-${crypto.randomUUID()}`;
  }
  return `qe-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const emptySubscribe = () => () => {};

function getFallbackPreferences(data: QuickEntryWorkspaceData): QuickPreferences {
  return {
    defaultPaymentMethod: "CASH",
    instantOneTapSale: true,
    defaultExpenseCategoryId: data.expenseCategories[0]?.id ?? "",
    defaultSupplierId: data.suppliers[0]?.id ?? "",
    defaultStockMovementType: "ADJUSTMENT_IN",
    rememberLastContext: true,
    lastCustomerId: "",
    lastSupplierId: data.suppliers[0]?.id ?? "",
    pinnedProductIds: [],
    recentProductIds: data.recentProductIds,
    macroSlots: {},
  };
}

function loadInitialPreferences(data: QuickEntryWorkspaceData): QuickPreferences {
  const fallback = getFallbackPreferences(data);

  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<QuickPreferences>;
    return {
      defaultPaymentMethod:
        parsed.defaultPaymentMethod === "UPI" ||
        parsed.defaultPaymentMethod === "CARD" ||
        parsed.defaultPaymentMethod === "CASH"
          ? parsed.defaultPaymentMethod
          : fallback.defaultPaymentMethod,
      instantOneTapSale:
        typeof parsed.instantOneTapSale === "boolean"
          ? parsed.instantOneTapSale
          : fallback.instantOneTapSale,
      defaultExpenseCategoryId:
        typeof parsed.defaultExpenseCategoryId === "string" &&
        data.expenseCategories.some((c) => c.id === parsed.defaultExpenseCategoryId)
          ? parsed.defaultExpenseCategoryId
          : fallback.defaultExpenseCategoryId,
      defaultSupplierId:
        typeof parsed.defaultSupplierId === "string" &&
        data.suppliers.some((s) => s.id === parsed.defaultSupplierId)
          ? parsed.defaultSupplierId
          : fallback.defaultSupplierId,
      defaultStockMovementType:
        parsed.defaultStockMovementType === "ADJUSTMENT_IN" ||
        parsed.defaultStockMovementType === "ADJUSTMENT_OUT" ||
        parsed.defaultStockMovementType === "DAMAGE_WRITE_OFF" ||
        parsed.defaultStockMovementType === "EXPIRY_WRITE_OFF"
          ? parsed.defaultStockMovementType
          : fallback.defaultStockMovementType,
      rememberLastContext:
        typeof parsed.rememberLastContext === "boolean" ? parsed.rememberLastContext : true,
      lastCustomerId:
        typeof parsed.lastCustomerId === "string" &&
        data.customers.some((c) => c.id === parsed.lastCustomerId)
          ? parsed.lastCustomerId
          : "",
      lastSupplierId:
        typeof parsed.lastSupplierId === "string" &&
        data.suppliers.some((s) => s.id === parsed.lastSupplierId)
          ? parsed.lastSupplierId
          : fallback.defaultSupplierId,
      pinnedProductIds: Array.isArray(parsed.pinnedProductIds)
        ? parsed.pinnedProductIds.filter((id): id is string => typeof id === "string")
        : [],
      recentProductIds: Array.isArray(parsed.recentProductIds)
        ? parsed.recentProductIds.filter((id): id is string => typeof id === "string")
        : fallback.recentProductIds,
      macroSlots:
        parsed.macroSlots && typeof parsed.macroSlots === "object"
          ? (parsed.macroSlots as Record<string, string>)
          : {},
    };
  } catch {
    return fallback;
  }
}

export function QuickEntryConsole({ initialData }: { initialData: QuickEntryWorkspaceData }) {
  const router = useRouter();
  const { toast } = useToast();

  const isHydrated = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const [prefOverrides, setPrefOverrides] = React.useState<QuickPreferences | null>(null);
  const prefs = React.useMemo(
    () =>
      prefOverrides ??
      (isHydrated ? loadInitialPreferences(initialData) : getFallbackPreferences(initialData)),
    [prefOverrides, isHydrated, initialData],
  );
  const setPrefs = React.useCallback(
    (updater: QuickPreferences | ((prev: QuickPreferences) => QuickPreferences)) => {
      setPrefOverrides((prevOverride) => {
        const base = prevOverride ?? loadInitialPreferences(initialData);
        const next = typeof updater === "function" ? updater(base) : updater;
        try {
          window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    [initialData],
  );
  const [showSettings, setShowSettings] = React.useState(false);
  const [showMacroHelp, setShowMacroHelp] = React.useState(false);
  const [showMoreModes, setShowMoreModes] = React.useState(false);
  const [showCatalogueList, setShowCatalogueList] = React.useState(false);
  const [showSaleCustomerPicker, setShowSaleCustomerPicker] = React.useState(false);
  const [scannerOpen, setScannerOpen] = React.useState(false);

  const [activeMode, setActiveMode] = React.useState<QuickEntryMode>(() => {
    if (initialData.permissions.canSell) return "SALE";
    if (initialData.permissions.canExpense) return "EXPENSE";
    if (initialData.permissions.canPurchase) return "PURCHASE";
    if (initialData.permissions.canCustomer) return "REPAYMENT";
    if (initialData.permissions.canAdjustInventory) return "STOCK";
    return "VOICE";
  });

  // Rush controls
  const [qtyMultiplier, setQtyMultiplier] = React.useState<number>(1);
  const [paymentMethod, setPaymentMethod] = React.useState<QuickPayMethod>(
    () => prefs.defaultPaymentMethod,
  );

  // Shared pickers
  const [productQuery, setProductQuery] = React.useState("");
  const [customerQuery, setCustomerQuery] = React.useState("");
  const [selectedCustomerId, setSelectedCustomerId] = React.useState<string>(() =>
    prefs.rememberLastContext ? prefs.lastCustomerId : "",
  );
  const [selectedSupplierId, setSelectedSupplierId] = React.useState<string>(() =>
    prefs.rememberLastContext && prefs.lastSupplierId
      ? prefs.lastSupplierId
      : prefs.defaultSupplierId,
  );

  // Cart for Sale (multi-item + loose weigh combined) / Udhaar / Purchase
  const [cartLines, setCartLines] = React.useState<QuickCartLine[]>([]);
  const [udhaarPaidNow, setUdhaarPaidNow] = React.useState("");
  const [purchasePaidNow, setPurchasePaidNow] = React.useState(false);
  const [weighDrawerOpen, setWeighDrawerOpen] = React.useState(false);
  const [weighProductId, setWeighProductId] = React.useState<string>(
    () =>
      initialData.products.find(
        (p) => p.isLoose || p.measurementType === "MASS" || p.measurementType === "VOLUME",
      )?.id ??
      initialData.products[0]?.id ??
      "",
  );

  // Expense form state
  const [expenseCategoryId, setExpenseCategoryId] = React.useState<string>(
    () => prefs.defaultExpenseCategoryId,
  );
  const [expenseAmount, setExpenseAmount] = React.useState("100");
  const [expenseNotes, setExpenseNotes] = React.useState("");

  // Repayment form state
  const [repaymentAmount, setRepaymentAmount] = React.useState("");
  const [repaymentNotes, setRepaymentNotes] = React.useState("");

  // Stock adjustment state
  const [stockProductId, setStockProductId] = React.useState<string>(
    () => initialData.products[0]?.id ?? "",
  );
  const [stockUnitId, setStockUnitId] = React.useState<string>(
    () => initialData.products[0]?.defaultSaleUnitId ?? "",
  );
  const [stockMovementType, setStockMovementType] =
    React.useState<QuickStockMovementType>(() => prefs.defaultStockMovementType);
  const [stockQty, setStockQty] = React.useState<number>(1);
  const [stockReason, setStockReason] = React.useState("Quick counter stock adjustment");

  // Batch & submission tracking + floating 1-tap undo banner + Hold/Resume bills
  const [batchQueue, setBatchQueue] = React.useState<QueuedBatchOperation[]>([]);
  const [heldBills, setHeldBills] = React.useState<QuickHeldBill[]>(() => initialData.heldBills);
  const [activeHeldSaleId, setActiveHeldSaleId] = React.useState<string | null>(null);
  const [holdingBill, setHoldingBill] = React.useState(false);
  const [submissions, setSubmissions] = React.useState<SubmissionRecord[]>([]);
  const [floatingUndoTarget, setFloatingUndoTarget] = React.useState<SubmissionRecord | null>(null);
  const [pendingKey, setPendingKey] = React.useState<string>(() => createIdempotencyKey());
  const [submitting, setSubmitting] = React.useState(false);
  const [undoingId, setUndoingId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!floatingUndoTarget || undoingId === floatingUndoTarget.id) return;
    const timer = window.setTimeout(() => {
      setFloatingUndoTarget((prev) => (prev?.id === floatingUndoTarget.id ? null : prev));
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [floatingUndoTarget, undoingId]);
  const [batchSubmitting, setBatchSubmitting] = React.useState(false);
  const [ambiguityWarning, setAmbiguityWarning] = React.useState<string | null>(null);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const wedgeBufferRef = React.useRef<{ code: string; lastTime: number }>({
    code: "",
    lastTime: 0,
  });

  // User preferences persisted directly inside setPrefs

  const productById = React.useMemo(() => {
    const map = new Map<string, QuickEntryProduct>();
    for (const product of initialData.products) {
      map.set(product.id, product);
    }
    return map;
  }, [initialData.products]);

  const favouriteProducts = React.useMemo(() => {
    const combinedIds = Array.from(
      new Set([...prefs.pinnedProductIds, ...initialData.topFavouriteIds]),
    );
    const list = combinedIds
      .map((id) => productById.get(id))
      .filter((p): p is QuickEntryProduct => Boolean(p));
    const merged = new Set(list.map((p) => p.id));
    for (const p of initialData.products) {
      if (list.length >= 16) break;
      if (!merged.has(p.id)) {
        list.push(p);
        merged.add(p.id);
      }
    }
    return list.slice(0, 16);
  }, [prefs.pinnedProductIds, initialData.topFavouriteIds, initialData.products, productById]);

  const recentProducts = React.useMemo(() => {
    const combinedIds = Array.from(
      new Set([...prefs.recentProductIds, ...initialData.recentProductIds]),
    );
    return combinedIds
      .map((id) => productById.get(id))
      .filter((p): p is QuickEntryProduct => Boolean(p))
      .slice(0, 6);
  }, [prefs.recentProductIds, initialData.recentProductIds, productById]);

  const filteredProducts = React.useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return initialData.products.slice(0, 20);
    const tokens = q.split(/\s+/).filter(Boolean);
    return initialData.products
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
  }, [initialData.products, productQuery]);

  const filteredCustomers = React.useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    if (!q) return initialData.customers;
    return initialData.customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone && c.phone.toLowerCase().includes(q)),
    );
  }, [initialData.customers, customerQuery]);

  const selectedCustomer = React.useMemo(
    () => initialData.customers.find((c) => c.id === selectedCustomerId) ?? null,
    [initialData.customers, selectedCustomerId],
  );

  const selectedStockProduct = React.useMemo(
    () => productById.get(stockProductId) ?? null,
    [productById, stockProductId],
  );

  const cartTotals = React.useMemo(() => {
    if (cartLines.length === 0) {
      return {
        grandTotal: "0.00",
        taxAmount: "0.00",
        subtotalGross: "0.00",
      };
    }
    try {
      const computed = computePosSaleTotals({
        gstRegistrationType: initialData.store.gstRegistrationType,
        billDiscountAmount: "0.00",
        applyRoundOff: false,
        lines: cartLines.map((line) => ({
          unitQty: line.qty,
          conversionFactor: line.conversionFactor,
          unitPrice: line.unitPrice,
          lineDiscountAmount: "0.00",
          taxMode: activeMode === "PURCHASE" ? "EXCLUSIVE" : line.taxMode,
          gstRate: line.gstRate,
        })),
      });
      return {
        grandTotal: formatFixedMoney(computed.grandTotal),
        taxAmount: formatFixedMoney(computed.taxAmount),
        subtotalGross: formatFixedMoney(computed.subtotalGross),
      };
    } catch {
      return { grandTotal: "0.00", taxAmount: "0.00", subtotalGross: "0.00" };
    }
  }, [cartLines, initialData.store.gstRegistrationType, activeMode]);

  const udhaarSplit = React.useMemo(
    () => computeUdhaarSplit(cartTotals.grandTotal, udhaarPaidNow),
    [cartTotals.grandTotal, udhaarPaidNow],
  );

  const updateRecentProduct = React.useCallback(
    (productId: string) => {
      setPrefs((prev) => ({
        ...prev,
        recentProductIds: [
          productId,
          ...prev.recentProductIds.filter((id) => id !== productId),
        ].slice(0, 12),
      }));
    },
    [setPrefs],
  );

  const togglePinProduct = React.useCallback(
    (productId: string) => {
      setPrefs((prev) => {
        const exists = prev.pinnedProductIds.includes(productId);
        return {
          ...prev,
          pinnedProductIds: exists
            ? prev.pinnedProductIds.filter((id) => id !== productId)
            : [productId, ...prev.pinnedProductIds].slice(0, 12),
        };
      });
    },
    [setPrefs],
  );

  const handleSelectMode = React.useCallback((nextMode: QuickEntryMode) => {
    setActiveMode(nextMode);
    setAmbiguityWarning(null);
    setPendingKey(createIdempotencyKey());
    if (SECONDARY_MODES.some((m) => m.mode === nextMode)) {
      setShowMoreModes(true);
    }
  }, []);

  // Direct 1-Tap Instant Sale post (used when 1-Tap Rush Mode is ON in Counter Sale)
  const postInstantOneTapSale = React.useCallback(
    async (product: QuickEntryProduct, qtyToSell: number) => {
      if (submitting) return;
      setAmbiguityWarning(null);
      setSubmitting(true);
      updateRecentProduct(product.id);

      const opKey = createIdempotencyKey();
      const built = buildInstantOneTapSalePayload({
        product,
        qtyMultiplier: qtyToSell,
        paymentMethod,
        gstRegistrationType: initialData.store.gstRegistrationType,
        customerId: selectedCustomerId || null,
      });

      const summary = `${qtyToSell}x ${product.name} (${paymentMethod})`;
      const amountLabel = `₹${built.grandTotal}`;
      const tempId = `sub-${Date.now()}`;

      setSubmissions((prev) => [
        {
          id: tempId,
          idempotencyKey: opKey,
          mode: "SALE",
          entityType: "SALE",
          summary,
          amountLabel,
          status: "PENDING",
          canUndo: false,
          createdAt: new Date().toLocaleTimeString(),
        },
        ...prev.slice(0, 14),
      ]);

      try {
        const res = await fetch("/api/v1/sales", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": opKey,
          },
          body: JSON.stringify(built.payload),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error?.message || "1-Tap sale failed");
        }

        const saleId = json?.data?.id as string | undefined;
        const docNumber = (json?.data?.invoiceNumber as string | undefined) ?? null;

        const postedRecord: SubmissionRecord = {
          id: tempId,
          idempotencyKey: opKey,
          mode: "SALE",
          entityType: "SALE",
          entityId: saleId,
          documentNumber: docNumber,
          summary,
          amountLabel,
          status: "POSTED",
          canUndo: Boolean(saleId && initialData.permissions.canVoidSale),
          createdAt: new Date().toLocaleTimeString(),
        };

        setSubmissions((prev) => prev.map((row) => (row.id === tempId ? postedRecord : row)));
        setFloatingUndoTarget(postedRecord);
        setQtyMultiplier(1);

        toast({
          title: `Sold ${qtyToSell}x ${product.name} (${amountLabel})`,
          description: `${paymentMethod}${docNumber ? ` · #${docNumber}` : ""} — tap Undo if mistapped${formatAutoWhatsAppSuffix(json?.data?.whatsappAuto)}`,
        });
        router.refresh();
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Could not post 1-Tap sale";
        setSubmissions((prev) =>
          prev.map((row) =>
            row.id === tempId ? { ...row, status: "FAILED", errorMessage: msg } : row,
          ),
        );
        setAmbiguityWarning(msg);
        toast({ variant: "destructive", title: "1-Tap Sale Failed", description: msg });
      } finally {
        setSubmitting(false);
      }
    },
    [
      submitting,
      updateRecentProduct,
      paymentMethod,
      initialData.store.gstRegistrationType,
      initialData.permissions.canVoidSale,
      selectedCustomerId,
      toast,
      router,
    ],
  );

  const addProductForCurrentMode = React.useCallback(
    (
      product: QuickEntryProduct,
      explicitQty?: number,
      options?: { forceAddToCart?: boolean },
    ) => {
      const effectiveQty = explicitQty ?? qtyMultiplier;
      setAmbiguityWarning(null);
      updateRecentProduct(product.id);

      if (activeMode === "STOCK") {
        setStockProductId(product.id);
        setStockUnitId(product.defaultSaleUnitId);
        return;
      }

      if (activeMode === "EXPENSE" || activeMode === "REPAYMENT" || activeMode === "VOICE") {
        setActiveMode("SALE");
      }

      // Open inline Weigh & Sell panel for loose/weight items when tapped (so customers can mix packets + loose items on one bill)
      if (
        !options?.forceAddToCart &&
        (activeMode === "SALE" || activeMode === "UDHAAR") &&
        product.isLoose &&
        initialData.permissions.canSell
      ) {
        setWeighProductId(product.id);
        setWeighDrawerOpen(true);
        return;
      }

      // ⚡ 1-Tap Instant Sale when in Counter Sale mode, Instant toggle is ON, cart is empty, and NOT forced into Bill List (e.g., barcode machine scan)
      if (
        !options?.forceAddToCart &&
        (activeMode === "SALE" || activeMode === "EXPENSE" || activeMode === "REPAYMENT" || activeMode === "VOICE") &&
        prefs.instantOneTapSale &&
        cartLines.length === 0 &&
        initialData.permissions.canSell
      ) {
        void postInstantOneTapSale(product, effectiveQty);
        return;
      }

      const defaultUnitId =
        activeMode === "PURCHASE" ? product.defaultPurchaseUnitId : product.defaultSaleUnitId;
      const unitInfo =
        product.units.find((u) => u.unitId === defaultUnitId) ?? product.units[0];
      if (!unitInfo) return;

      const resolvedPrice =
        activeMode === "PURCHASE"
          ? product.purchasePrice ?? product.sellingPrice
          : unitInfo.unitSellingPrice ?? product.sellingPrice;

      if (activeMode === "PURCHASE" && product.preferredSupplierId) {
        setSelectedSupplierId(product.preferredSupplierId);
      }

      setCartLines((prev) => {
        const existingIndex = prev.findIndex(
          (line) => line.productId === product.id && line.unitId === unitInfo.unitId,
        );
        if (existingIndex >= 0) {
          return prev.map((line, idx) =>
            idx === existingIndex
              ? { ...line, qty: Math.max(1, Number((line.qty + effectiveQty).toFixed(3))) }
              : line,
          );
        }
        return [
          ...prev,
          {
            lineKey: `${product.id}-${unitInfo.unitId}-${Date.now()}`,
            productId: product.id,
            productName: product.name,
            unitId: unitInfo.unitId,
            unitSymbol: unitInfo.symbol,
            conversionFactor: unitInfo.factorToBase,
            qty: Math.max(1, effectiveQty),
            unitPrice: resolvedPrice,
            taxMode: product.taxMode,
            gstRate: product.gstRate,
            batchNumber: "",
            expiryDate: "",
          },
        ];
      });
      setQtyMultiplier(1);
    },
    [
      qtyMultiplier,
      updateRecentProduct,
      activeMode,
      prefs.instantOneTapSale,
      cartLines.length,
      initialData.permissions.canSell,
      postInstantOneTapSale,
    ],
  );

  const adjustCartLineQty = React.useCallback((lineKey: string, delta: number) => {
    setCartLines((prev) =>
      prev
        .map((line) =>
          line.lineKey === lineKey
            ? { ...line, qty: Number((line.qty + delta).toFixed(3)) }
            : line,
        )
        .filter((line) => line.qty > 0),
    );
  }, []);

  const changeCartLineUnit = React.useCallback(
    (lineKey: string, nextUnitId: string) => {
      setCartLines((prev) =>
        prev.map((line) => {
          if (line.lineKey !== lineKey) return line;
          const product = productById.get(line.productId);
          const unit = product?.units.find((u) => u.unitId === nextUnitId);
          if (!product || !unit) return line;
          const nextPrice =
            activeMode === "PURCHASE"
              ? product.purchasePrice ?? line.unitPrice
              : unit.unitSellingPrice ??
                formatFixedMoney(Number(product.sellingPrice) * Number(unit.factorToBase));
          return {
            ...line,
            unitId: unit.unitId,
            unitSymbol: unit.symbol,
            conversionFactor: unit.factorToBase,
            unitPrice: nextPrice,
          };
        }),
      );
    },
    [productById, activeMode],
  );

  const handleBarcodeDetected = React.useCallback(
    async (rawBarcode: string) => {
      const normalized = rawBarcode.trim().toLowerCase();
      const localMatch = initialData.products.find(
        (p) =>
          (p.barcode && p.barcode.toLowerCase() === normalized) ||
          p.sku.toLowerCase() === normalized,
      );
      if (localMatch) {
        addProductForCurrentMode(localMatch, undefined, { forceAddToCart: true });
        toast({
          title: "Added to Bill List",
          description: `${localMatch.name} (₹${localMatch.sellingPrice})`,
        });
        return;
      }

      try {
        const res = await fetch(
          `/api/v1/products/lookup?q=${encodeURIComponent(rawBarcode.trim())}`,
        );
        const json = await res.json();
        const found = json?.data?.items?.[0] ?? json?.data?.[0];
        if (found) {
          const mapped = productById.get(found.id);
          if (mapped) {
            addProductForCurrentMode(mapped, undefined, { forceAddToCart: true });
            toast({
              title: "Added to Bill List",
              description: `${mapped.name} (₹${mapped.sellingPrice})`,
            });
            return;
          }
        }
      } catch {
        // Handled below
      }

      toast({
        variant: "destructive",
        title: "Barcode not found",
        description: `No active product matches barcode "${rawBarcode}".`,
      });
    },
    [initialData.products, productById, addProductForCurrentMode, toast],
  );

  const handleAddMeasuredToBill = React.useCallback(
    (params: {
      product: QuickEntryProduct;
      unitId: string;
      unitSymbol: string;
      conversionFactor: string;
      unitQty: number;
      unitPrice: string;
      netGramsOrMl: number;
      tareGrams: number;
      viaScale: boolean;
    }) => {
      setAmbiguityWarning(null);
      updateRecentProduct(params.product.id);
      setCartLines((prev) => {
        const existingIndex = prev.findIndex(
          (line) => line.productId === params.product.id && line.unitId === params.unitId,
        );
        if (existingIndex >= 0) {
          return prev.map((line, idx) =>
            idx === existingIndex
              ? {
                  ...line,
                  qty: Number((line.qty + params.unitQty).toFixed(3)),
                  unitPrice: params.unitPrice,
                }
              : line,
          );
        }
        return [
          ...prev,
          {
            lineKey: `${params.product.id}-${params.unitId}-${Date.now()}`,
            productId: params.product.id,
            productName: params.product.name,
            unitId: params.unitId,
            unitSymbol: params.unitSymbol,
            conversionFactor: params.conversionFactor,
            qty: Number(params.unitQty.toFixed(3)),
            unitPrice: params.unitPrice,
            taxMode: params.product.taxMode,
            gstRate: params.product.gstRate,
            batchNumber: "",
            expiryDate: "",
          },
        ];
      });
      const isVol =
        params.product.measurementType === "VOLUME" ||
        params.product.baseUnitSymbol.toLowerCase() === "l" ||
        params.product.baseUnitSymbol.toLowerCase() === "ml";
      const smallUnit = isVol ? "ml" : "g";
      const amt = formatFixedMoney(params.unitQty * Number(params.unitPrice));
      setWeighDrawerOpen(false);
      toast({
        title: "Added to Bill List",
        description: `${params.netGramsOrMl} ${smallUnit} ${params.product.name} — ₹${amt}${params.tareGrams > 0 ? ` (after ${params.tareGrams}${smallUnit} tare)` : ""}${params.viaScale ? " · Scale" : ""}`,
      });
    },
    [updateRecentProduct, toast],
  );

  const buildCurrentOperationSpec = React.useCallback((): {
    ok: true;
    op: Omit<QueuedBatchOperation, "clientOpId" | "status">;
  } | { ok: false; message: string } => {
    if (activeMode === "SALE" || activeMode === "UDHAAR") {
      if (cartLines.length === 0) {
        return {
          ok: false,
          message: "Tap a product tile, weigh a loose item, or scan a barcode to build a bill.",
        };
      }
      const isCredit = activeMode === "UDHAAR";
      if (isCredit && !selectedCustomerId) {
        return {
          ok: false,
          message: "Clarification needed: Select the customer for this Udhaar entry.",
        };
      }
      const totalMoney = cartTotals.grandTotal;
      if (isCredit && !udhaarSplit.ok) {
        return {
          ok: false,
          message: udhaarSplit.errorMessage || "Check Paid Now amount.",
        };
      }
      const hasPaidNow = isCredit && Number(udhaarSplit.paidAmount) > 0;
      const hasCreditRemaining = isCredit && Number(udhaarSplit.creditAmount) > 0;
      const saleLabel = !isCredit
        ? `Sale (${paymentMethod}): ${cartLines.length} item(s)`
        : hasPaidNow && hasCreditRemaining
          ? `Split Udhaar: ₹${udhaarSplit.paidAmount} ${paymentMethod} + ₹${udhaarSplit.creditAmount} Khata`
          : hasPaidNow && !hasCreditRemaining
            ? `Sale (${paymentMethod}): ${cartLines.length} item(s)`
            : `Udhaar: ${cartLines.length} item(s)`;
      return {
        ok: true,
        op: {
          idempotencyKey: pendingKey,
          kind: "SALE",
          label: saleLabel,
          amountLabel: `₹${totalMoney}`,
          payload: {
            action: "COMPLETE",
            customerId: selectedCustomerId || null,
            overrideCreditLimit: false,
            billDiscountAmount: "0.00",
            applyRoundOff: false,
            notes: isCredit
              ? hasPaidNow
                ? `Quick Entry (Split ${paymentMethod} + UDHAAR)`
                : "Quick Entry (UDHAAR)"
              : `Quick Entry (${paymentMethod})`,
            items: cartLines.map((line) => ({
              productId: line.productId,
              unitId: line.unitId,
              unitQty: String(line.qty),
              unitPrice: line.unitPrice,
              lineDiscountAmount: "0.00",
            })),
            payments: isCredit
              ? hasPaidNow
                ? [
                    {
                      paymentMethod,
                      amount: udhaarSplit.paidAmount,
                      referenceNumber: null,
                    },
                  ]
                : []
              : [
                  {
                    paymentMethod,
                    amount: totalMoney,
                    referenceNumber: null,
                  },
                ],
            creditAmount: isCredit ? udhaarSplit.creditAmount : "0.00",
          },
        },
      };
    }

    if (activeMode === "PURCHASE") {
      if (!selectedSupplierId) {
        return { ok: false, message: "Clarification needed: Choose a supplier for Quick Purchase." };
      }
      if (cartLines.length === 0) {
        return { ok: false, message: "Add at least one product to record supplier inward stock." };
      }
      for (const line of cartLines) {
        const prod = productById.get(line.productId);
        if (prod?.trackBatches && !line.batchNumber.trim()) {
          return {
            ok: false,
            message: `Batch number is required for ${prod.name}.`,
          };
        }
        if (prod?.trackExpiry && !line.expiryDate.trim()) {
          return {
            ok: false,
            message: `Expiry date is required for ${prod.name}.`,
          };
        }
      }
      return {
        ok: true,
        op: {
          idempotencyKey: pendingKey,
          kind: "PURCHASE",
          label: `Purchase (${cartLines.length} item${cartLines.length > 1 ? "s" : ""})`,
          amountLabel: `₹${cartTotals.grandTotal}`,
          payload: {
            supplierId: selectedSupplierId,
            freightCharges: "0.00",
            notes: "Quick Purchase Entry",
            items: cartLines.map((line) => ({
              productId: line.productId,
              unitId: line.unitId,
              unitQty: String(line.qty),
              unitPrice: line.unitPrice,
              discountAmount: "0.00",
              gstRate: line.gstRate,
              batchNumber: line.batchNumber.trim() || null,
              expiryDate: line.expiryDate.trim() || null,
            })),
            initialPayment: purchasePaidNow
              ? {
                  amount: cartTotals.grandTotal,
                  paymentMethod,
                  referenceNumber: null,
                  notes: "Quick Purchase Immediate Payment",
                }
              : null,
          },
        },
      };
    }

    if (activeMode === "EXPENSE") {
      if (!expenseCategoryId) {
        return { ok: false, message: "Clarification needed: Choose an expense category." };
      }
      const amt = Number(expenseAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        return { ok: false, message: "Enter an expense amount greater than ₹0." };
      }
      const catName =
        initialData.expenseCategories.find((c) => c.id === expenseCategoryId)?.name ?? "Expense";
      return {
        ok: true,
        op: {
          idempotencyKey: pendingKey,
          kind: "EXPENSE",
          label: `${catName} (${paymentMethod})`,
          amountLabel: `₹${formatFixedMoney(amt)}`,
          payload: {
            categoryId: expenseCategoryId,
            amount: formatFixedMoney(amt),
            paymentMethod,
            notes: expenseNotes.trim() || `Quick ${catName} entry`,
          },
        },
      };
    }

    if (activeMode === "REPAYMENT") {
      if (!selectedCustomerId) {
        return {
          ok: false,
          message: "Clarification needed: Select the customer making this Udhaar repayment.",
        };
      }
      const amt = Number(repaymentAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        return { ok: false, message: "Enter a repayment amount greater than ₹0." };
      }
      return {
        ok: true,
        op: {
          idempotencyKey: pendingKey,
          kind: "REPAYMENT",
          customerId: selectedCustomerId,
          label: `Repayment: ${selectedCustomer?.name ?? "Customer"} (${paymentMethod})`,
          amountLabel: `₹${formatFixedMoney(amt)}`,
          payload: {
            amount: formatFixedMoney(amt),
            paymentMethod,
            referenceNumber: null,
            notes: repaymentNotes.trim() || "Quick Udhaar repayment",
          },
        },
      };
    }

    if (activeMode === "STOCK") {
      if (!stockProductId || !stockUnitId) {
        return { ok: false, message: "Clarification needed: Pick a product for stock adjustment." };
      }
      if (!Number.isFinite(stockQty) || stockQty <= 0) {
        return { ok: false, message: "Adjustment quantity must be greater than zero." };
      }
      if (stockReason.trim().length < 2) {
        return { ok: false, message: "Enter a short adjustment reason." };
      }
      const prodName = productById.get(stockProductId)?.name ?? "Product";
      return {
        ok: true,
        op: {
          idempotencyKey: pendingKey,
          kind: "STOCK_ADJUSTMENT",
          label: `${stockMovementType.replace(/_/g, " ")}: ${prodName}`,
          amountLabel: `${stockQty} unit(s)`,
          payload: {
            productId: stockProductId,
            unitId: stockUnitId,
            qty: String(stockQty),
            movementType: stockMovementType,
            reason: stockReason.trim(),
          },
        },
      };
    }

    return { ok: false, message: "Use Kirana Voice Assistant below for voice commands." };
  }, [
    activeMode,
    cartLines,
    cartTotals.grandTotal,
    udhaarSplit,
    selectedCustomerId,
    selectedCustomer,
    selectedSupplierId,
    paymentMethod,
    pendingKey,
    productById,
    purchasePaidNow,
    expenseCategoryId,
    expenseAmount,
    expenseNotes,
    initialData.expenseCategories,
    repaymentAmount,
    repaymentNotes,
    stockProductId,
    stockUnitId,
    stockQty,
    stockMovementType,
    stockReason,
  ]);

  const handleCommitNow = React.useCallback(async () => {
    if (submitting || activeMode === "VOICE") return;

    const built = buildCurrentOperationSpec();
    if (!built.ok) {
      setAmbiguityWarning(built.message);
      return;
    }
    setAmbiguityWarning(null);
    setFloatingUndoTarget(null);
    setSubmitting(true);

    const spec = built.op;
    const tempSubmissionId = `sub-${Date.now()}`;
    setSubmissions((prev) => [
      {
        id: tempSubmissionId,
        idempotencyKey: spec.idempotencyKey,
        mode: activeMode,
        entityType:
          spec.kind === "REPAYMENT"
            ? "CUSTOMER_PAYMENT"
            : spec.kind === "STOCK_ADJUSTMENT"
              ? "STOCK_ADJUSTMENT"
              : spec.kind,
        summary: spec.label,
        amountLabel: spec.amountLabel,
        status: "PENDING",
        canUndo: false,
        createdAt: new Date().toLocaleTimeString(),
      },
      ...prev.slice(0, 14),
    ]);

    try {
      let url = "/api/v1/sales";
      let requestBody: Record<string, unknown> = spec.payload;
      const completingHeldId = spec.kind === "SALE" ? activeHeldSaleId : null;
      if (completingHeldId) {
        url = `/api/v1/sales/${completingHeldId}/complete`;
        const { action: _ignoredAction, ...completeBody } = spec.payload;
        void _ignoredAction;
        requestBody = completeBody;
      } else if (spec.kind === "PURCHASE") url = "/api/v1/purchases";
      else if (spec.kind === "EXPENSE") url = "/api/v1/expenses";
      else if (spec.kind === "REPAYMENT") url = `/api/v1/customers/${spec.customerId}/payments`;
      else if (spec.kind === "STOCK_ADJUSTMENT") url = "/api/v1/inventory/adjustments";

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": spec.idempotencyKey,
        },
        body: JSON.stringify(requestBody),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || "Failed to record quick entry");
      }

      const createdId =
        json?.data?.id ?? json?.data?.purchaseId ?? json?.data?.paymentId ?? json?.data?.movementId;
      const docNumber =
        json?.data?.invoiceNumber ??
        json?.data?.purchaseNumber ??
        json?.data?.grnNumber ??
        json?.data?.expenseNumber ??
        json?.data?.receiptNumber ??
        null;

      const canUndo =
        ((spec.kind === "SALE" ||
          (spec.kind === "REPAYMENT" && Boolean(spec.customerId))) &&
          initialData.permissions.canVoidSale) ||
        (spec.kind === "EXPENSE" && initialData.permissions.canExpense);

      const postedRecord: SubmissionRecord = {
        id: tempSubmissionId,
        idempotencyKey: spec.idempotencyKey,
        mode: activeMode,
        entityType:
          spec.kind === "REPAYMENT"
            ? "CUSTOMER_PAYMENT"
            : spec.kind === "STOCK_ADJUSTMENT"
              ? "STOCK_ADJUSTMENT"
              : spec.kind,
        entityId: typeof createdId === "string" ? createdId : undefined,
        documentNumber: typeof docNumber === "string" ? docNumber : null,
        customerId: spec.kind === "REPAYMENT" ? spec.customerId : selectedCustomer?.id,
        customerPhone: selectedCustomer?.phone ?? null,
        summary: spec.label,
        amountLabel: spec.amountLabel,
        status: "POSTED",
        canUndo,
        createdAt: new Date().toLocaleTimeString(),
      };

      setSubmissions((prev) => prev.map((row) => (row.id === tempSubmissionId ? postedRecord : row)));
      if (canUndo) {
        setFloatingUndoTarget(postedRecord);
      }

      setPrefs((prev) => ({
        ...prev,
        lastCustomerId:
          prev.rememberLastContext && selectedCustomerId ? selectedCustomerId : prev.lastCustomerId,
        lastSupplierId:
          prev.rememberLastContext && selectedSupplierId ? selectedSupplierId : prev.lastSupplierId,
      }));

      if (completingHeldId) {
        setHeldBills((prev) => prev.filter((b) => b.id !== completingHeldId));
        setActiveHeldSaleId(null);
      }

      if (spec.kind === "SALE" || spec.kind === "PURCHASE") {
        setCartLines([]);
        setUdhaarPaidNow("");
      } else if (spec.kind === "EXPENSE") {
        setExpenseNotes("");
      } else if (spec.kind === "REPAYMENT") {
        setRepaymentAmount("");
        setRepaymentNotes("");
      }
      setPendingKey(createIdempotencyKey());

      toast({
        title: "Recorded successfully",
        description: `${spec.label} (${spec.amountLabel})${docNumber ? ` — #${docNumber}` : ""}${formatAutoWhatsAppSuffix(json?.data?.whatsappAuto)}`,
      });
      router.refresh();
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Transaction failed";
      setSubmissions((prev) =>
        prev.map((row) =>
          row.id === tempSubmissionId ? { ...row, status: "FAILED", errorMessage: msg } : row,
        ),
      );
      setAmbiguityWarning(msg);
      toast({ variant: "destructive", title: "Quick Entry failed", description: msg });
    } finally {
      setSubmitting(false);
    }
  }, [
    submitting,
    activeMode,
    activeHeldSaleId,
    buildCurrentOperationSpec,
    initialData.permissions.canVoidSale,
    initialData.permissions.canExpense,
    selectedCustomerId,
    selectedCustomer,
    selectedSupplierId,
    setPrefs,
    toast,
    router,
  ]);

  const handleHoldCurrentBill = React.useCallback(async () => {
    if (holdingBill || submitting || (activeMode !== "SALE" && activeMode !== "UDHAAR")) {
      return;
    }
    if (cartLines.length === 0) {
      setAmbiguityWarning("Add at least one item before holding a bill.");
      return;
    }

    setAmbiguityWarning(null);
    setHoldingBill(true);
    try {
      const res = await fetch("/api/v1/sales", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": createIdempotencyKey(),
        },
        body: JSON.stringify({
          action: "HOLD",
          customerId: selectedCustomerId || null,
          billDiscountAmount: "0.00",
          notes: activeMode === "UDHAAR" ? "Quick Sell Hold (Udhaar)" : "Quick Sell Hold",
          items: cartLines.map((line) => ({
            productId: line.productId,
            unitId: line.unitId,
            unitQty: String(line.qty),
            unitPrice: line.unitPrice,
            lineDiscountAmount: "0.00",
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json?.error?.message || "Failed to hold bill");
      }

      const previousHeldId = activeHeldSaleId;
      if (previousHeldId) {
        await fetch(`/api/v1/sales/${previousHeldId}/hold`, { method: "DELETE" }).catch(() => null);
      }

      const createdHold: QuickHeldBill = {
        id: json.data.id,
        saleDate: json.data.saleDate,
        customerId: selectedCustomerId || null,
        customerName: selectedCustomer?.name ?? null,
        grandTotal: json.data.grandTotal,
        items: cartLines.map((line) => ({
          productId: line.productId,
          productName: line.productName,
          unitId: line.unitId,
          unitQty: String(line.qty),
          unitPrice: line.unitPrice,
          lineDiscountAmount: "0.00",
        })),
      };

      setHeldBills((prev) => [
        createdHold,
        ...(previousHeldId ? prev.filter((b) => b.id !== previousHeldId) : prev),
      ]);
      setCartLines([]);
      setActiveHeldSaleId(null);
      setPendingKey(createIdempotencyKey());
      toast({
        title: "Bill Held",
        description: `₹${json.data.grandTotal}${createdHold.customerName ? ` (${createdHold.customerName})` : ""} moved to Held Bills.`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to hold bill";
      setAmbiguityWarning(msg);
      toast({ variant: "destructive", title: "Could not hold bill", description: msg });
    } finally {
      setHoldingBill(false);
    }
  }, [
    holdingBill,
    submitting,
    activeMode,
    cartLines,
    selectedCustomerId,
    selectedCustomer,
    activeHeldSaleId,
    toast,
  ]);

  const handleResumeHeldBill = React.useCallback(
    (held: QuickHeldBill) => {
      const resumedLines: QuickCartLine[] = [];
      for (const item of held.items) {
        const product = productById.get(item.productId);
        if (!product) continue;
        const unitOpt = product.units.find((u) => u.unitId === item.unitId);
        const qtyNum = Number(item.unitQty);
        resumedLines.push({
          lineKey: `${product.id}::${item.unitId}`,
          productId: product.id,
          productName: product.name,
          unitId: item.unitId,
          unitSymbol: unitOpt?.symbol ?? product.baseUnitSymbol,
          conversionFactor: unitOpt?.factorToBase ?? "1.000000",
          qty: Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1,
          unitPrice: item.unitPrice,
          taxMode: product.taxMode,
          gstRate: product.gstRate,
          batchNumber: "",
          expiryDate: "",
        });
      }

      if (resumedLines.length === 0) {
        toast({
          variant: "destructive",
          title: "Cannot resume bill",
          description: "Items in this held bill are no longer active in the catalog.",
        });
        return;
      }

      setCartLines(resumedLines);
      setSelectedCustomerId(held.customerId ?? "");
      setActiveHeldSaleId(held.id);
      setAmbiguityWarning(null);
      setPendingKey(createIdempotencyKey());
      if (activeMode !== "UDHAAR") {
        setActiveMode("SALE");
      }
      if (prefs.instantOneTapSale) {
        setPrefs((prev) => ({ ...prev, instantOneTapSale: false }));
      }
      toast({
        title: "Held Bill Resumed",
        description: `Loaded ${resumedLines.length} item(s) — add more items or click Save Bill.`,
      });
    },
    [productById, activeMode, prefs.instantOneTapSale, setPrefs, toast],
  );

  const handleDiscardHeldBill = React.useCallback(
    async (heldId: string) => {
      try {
        const res = await fetch(`/api/v1/sales/${heldId}/hold`, { method: "DELETE" });
        if (!res.ok) {
          throw new Error("Could not remove held bill");
        }
        setHeldBills((prev) => prev.filter((b) => b.id !== heldId));
        if (activeHeldSaleId === heldId) {
          setActiveHeldSaleId(null);
          setCartLines([]);
        }
        toast({ title: "Held bill discarded" });
      } catch (error) {
        toast({
          variant: "destructive",
          title: "Discard failed",
          description: error instanceof Error ? error.message : "Could not discard held bill",
        });
      }
    },
    [activeHeldSaleId, toast],
  );

  const handleAddToBatchQueue = React.useCallback(() => {
    const built = buildCurrentOperationSpec();
    if (!built.ok) {
      setAmbiguityWarning(built.message);
      return;
    }
    setAmbiguityWarning(null);
    const clientOpId = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setBatchQueue((prev) => [
      ...prev,
      {
        clientOpId,
        ...built.op,
        status: "PENDING",
      },
    ]);

    if (built.op.kind === "SALE" || built.op.kind === "PURCHASE") {
      setCartLines([]);
    } else if (built.op.kind === "EXPENSE") {
      setExpenseNotes("");
    } else if (built.op.kind === "REPAYMENT") {
      setRepaymentAmount("");
      setRepaymentNotes("");
    }
    setPendingKey(createIdempotencyKey());

    toast({
      title: "Added to Batch Queue",
      description: `${built.op.label} (${built.op.amountLabel}) ready to post.`,
    });
  }, [buildCurrentOperationSpec, toast]);

  const handleExecuteBatch = React.useCallback(async () => {
    const pendingOps = batchQueue.filter((item) => item.status !== "POSTED");
    if (pendingOps.length === 0 || batchSubmitting) return;

    setBatchSubmitting(true);
    try {
      const res = await fetch("/api/v1/quick-entry/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operations: pendingOps.map((op) => ({
            clientOpId: op.clientOpId,
            idempotencyKey: op.idempotencyKey,
            kind: op.kind,
            ...(op.customerId ? { customerId: op.customerId } : {}),
            payload: op.payload,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || "Batch execution failed");
      }

      const resultList: QuickBatchItemResult[] = json.data?.results ?? [];
      const resultMap = new Map(resultList.map((r) => [r.clientOpId, r]));

      setBatchQueue((prev) =>
        prev.map((item) => {
          const match = resultMap.get(item.clientOpId);
          if (!match) return item;
          return {
            ...item,
            status: match.status === "SUCCESS" ? "POSTED" : "FAILED",
            errorMessage: match.errorMessage,
          };
        }),
      );

      const customerById = new Map(initialData.customers.map((c) => [c.id, c]));
      const postedSubs: SubmissionRecord[] = resultList
        .filter((r) => r.status === "SUCCESS" && r.entityType)
        .map((r) => {
          const orig = pendingOps.find((o) => o.clientOpId === r.clientOpId);
          const origCustId = orig?.customerId;
          const origCust = origCustId ? customerById.get(origCustId) : undefined;
          return {
            id: `bsub-${r.clientOpId}-${Date.now()}`,
            idempotencyKey: orig?.idempotencyKey ?? "",
            mode:
              r.kind === "PURCHASE"
                ? "PURCHASE"
                : r.kind === "EXPENSE"
                  ? "EXPENSE"
                  : r.kind === "REPAYMENT"
                    ? "REPAYMENT"
                    : r.kind === "STOCK_ADJUSTMENT"
                      ? "STOCK"
                      : "SALE",
            entityType: r.entityType!,
            entityId: r.entityId,
            documentNumber: r.documentNumber,
            customerId: origCustId,
            customerPhone: origCust?.phone ?? null,
            summary: r.summary ?? r.kind,
            amountLabel: orig?.amountLabel ?? "",
            status: "POSTED",
            canUndo:
              ((r.entityType === "SALE" ||
                (r.entityType === "CUSTOMER_PAYMENT" && Boolean(origCustId))) &&
                initialData.permissions.canVoidSale) ||
              (r.entityType === "EXPENSE" && initialData.permissions.canExpense),
            createdAt: new Date().toLocaleTimeString(),
          };
        });

      if (postedSubs.length > 0) {
        setSubmissions((prev) => [...postedSubs, ...prev].slice(0, 15));
      }

      toast({
        title: `Batch complete: ${json.data.succeededCount} posted`,
        description:
          json.data.failedCount > 0
            ? `${json.data.failedCount} item(s) need attention — inspect queue errors.`
            : "All queued entries posted cleanly.",
        variant: json.data.failedCount > 0 ? "destructive" : "default",
      });
      router.refresh();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Batch failed",
        description: error instanceof Error ? error.message : "Could not submit batch",
      });
    } finally {
      setBatchSubmitting(false);
    }
  }, [
    batchQueue,
    batchSubmitting,
    initialData.customers,
    initialData.permissions.canVoidSale,
    initialData.permissions.canExpense,
    toast,
    router,
  ]);

  const handleControlledUndo = React.useCallback(
    async (record: SubmissionRecord) => {
      if (!record.entityId || record.status !== "POSTED" || !record.canUndo || undoingId) return;
      let endpoint = "";
      if (record.entityType === "SALE") {
        endpoint = `/api/v1/sales/${record.entityId}/void`;
      } else if (record.entityType === "EXPENSE") {
        endpoint = `/api/v1/expenses/${record.entityId}/void`;
      } else if (record.entityType === "CUSTOMER_PAYMENT" && record.customerId) {
        endpoint = `/api/v1/customers/${record.customerId}/payments/${record.entityId}/void`;
      } else {
        return;
      }
      setUndoingId(record.id);
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `qe-undo-${record.entityId}`,
          },
          body: JSON.stringify({ reason: "Controlled Undo from Quick Entry Mode" }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error?.message || "Could not reverse transaction");
        }
        setSubmissions((prev) =>
          prev.map((row) =>
            row.id === record.id ? { ...row, status: "REVERSED", canUndo: false } : row,
          ),
        );
        setFloatingUndoTarget((prev) => (prev?.id === record.id ? null : prev));
        toast({
          title: "Undo completed",
          description: `Reversed ${record.summary} safely in ledger & inventory.`,
        });
        router.refresh();
      } catch (error) {
        toast({
          variant: "destructive",
          title: "Undo blocked",
          description: error instanceof Error ? error.message : "Reversal failed",
        });
      } finally {
        setUndoingId(null);
      }
    },
    [undoingId, toast, router],
  );

  const handleShareQuickWhatsApp = React.useCallback(
    async (record: SubmissionRecord) => {
      if (!record.entityId || !record.customerPhone) return;
      try {
        const payload =
          record.entityType === "CUSTOMER_PAYMENT"
            ? {
                messageType: "PAYMENT_RECEIPT",
                paymentId: record.entityId,
                customerId: record.customerId,
                recipientPhone: record.customerPhone,
              }
            : {
                messageType: "BILL_SHARE",
                saleId: record.entityId,
                customerId: record.customerId,
                recipientPhone: record.customerPhone,
              };
        const res = await fetch("/api/v1/whatsapp/outbox", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": createIdempotencyKey(),
          },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          throw new Error(json?.error?.message || "Could not prepare WhatsApp message");
        }
        if (json.data.status === "SENT_API") {
          toast({
            title: "Sent on WhatsApp",
            description: `Delivered ${record.documentNumber || "receipt"} with customer Khata link.`,
          });
        } else {
          window.open(json.data.waMeUrl, "_blank", "noopener,noreferrer");
          toast({
            title: "WhatsApp ready",
            description: "Opened WhatsApp with itemized summary & customer Khata link.",
          });
        }
      } catch (error) {
        toast({
          variant: "destructive",
          title: "WhatsApp failed",
          description: error instanceof Error ? error.message : "Check customer phone number",
        });
      }
    },
    [toast],
  );

  // Global Keyboard Shortcuts + Always-On USB/Bluetooth Keyboard-Wedge Barcode Listener
  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      // Mode switch shortcuts: Alt+1..7 anywhere
      const modeByDigit: Record<string, QuickEntryMode> = {
        "1": "SALE",
        "2": "PURCHASE",
        "3": "EXPENSE",
        "4": "UDHAAR",
        "5": "REPAYMENT",
        "6": "STOCK",
        "7": "VOICE",
      };
      if (e.altKey && modeByDigit[e.key]) {
        e.preventDefault();
        handleSelectMode(modeByDigit[e.key]!);
        return;
      }

      // USB Macro Keypad F1..F6 triggers favourite product slot (respects 1-Tap & multiplier)
      if (MACRO_KEYS.includes(e.key as (typeof MACRO_KEYS)[number])) {
        e.preventDefault();
        const slotIndex = MACRO_KEYS.indexOf(e.key as (typeof MACRO_KEYS)[number]);
        const mappedId = prefs.macroSlots[e.key] || favouriteProducts[slotIndex]?.id || undefined;
        const prod = mappedId ? productById.get(mappedId) : undefined;
        if (prod) {
          addProductForCurrentMode(prod);
        }
        return;
      }

      if (e.key === "/" && !inInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if ((e.ctrlKey && e.key === "Enter") || e.key === "F9") {
        e.preventDefault();
        void handleCommitNow();
        return;
      }

      // Always-on zero-click USB/Bluetooth Barcode Scanner detection outside inputs
      if (!inInput) {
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
          void handleBarcodeDetected(step.scannedCode);
          return;
        }

        // Single digit 1..7 outside rapid scan switches mode when buffer wasn't active
        if (!step.scannedCode && modeByDigit[e.key] && wedgeBufferRef.current.code.length <= 1) {
          // Only trigger quick mode shortcut if user presses single digit slowly
          const gap = Date.now() - wedgeBufferRef.current.lastTime;
          if (gap === 0) {
            // handled on next key or ignored if part of barcode
          }
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleSelectMode,
    prefs.macroSlots,
    favouriteProducts,
    productById,
    addProductForCurrentMode,
    handleCommitNow,
    handleBarcodeDetected,
  ]);

  const isModeAllowed = React.useCallback(
    (mode: QuickEntryMode): boolean => {
      switch (mode) {
        case "SALE":
        case "UDHAAR":
          return initialData.permissions.canSell;
        case "PURCHASE":
          return initialData.permissions.canPurchase;
        case "EXPENSE":
          return initialData.permissions.canExpense;
        case "REPAYMENT":
          return initialData.permissions.canCustomer;
        case "STOCK":
          return initialData.permissions.canAdjustInventory;
        case "VOICE":
          return true;
      }
    },
    [initialData.permissions],
  );

  const showProductPanel =
    activeMode === "SALE" ||
    activeMode === "UDHAAR" ||
    activeMode === "PURCHASE" ||
    activeMode === "STOCK";

  const showCustomerPanel =
    activeMode === "UDHAAR" ||
    activeMode === "REPAYMENT" ||
    (activeMode === "SALE" && showSaleCustomerPicker);

  const showCartRightColumn =
    !prefs.instantOneTapSale ||
    cartLines.length > 0 ||
    weighDrawerOpen ||
    activeMode !== "SALE" ||
    batchQueue.length > 0;

  return (
    <div className="space-y-4 pb-24">
      {/* Top Rush Counter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#172B4D]/15 bg-white p-3.5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#172B4D] text-[#16B8A6]">
            <Zap className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-[#172B4D]">Quick Sell &amp; Entry</h1>
              {prefs.instantOneTapSale && activeMode === "SALE" ? (
                <Badge className="bg-[#16B8A6] text-[11px] font-bold text-white hover:bg-[#16B8A6]">
                  1-Tap Sell ON
                </Badge>
              ) : null}
            </div>
            <p className="text-xs text-slate-600">
              {prefs.instantOneTapSale && activeMode === "SALE"
                ? "Tap any item or scan barcode to make a bill in 1 click"
                : "Cart Mode — tap items to add, then click Save Bill"}
            </p>
          </div>
        </div>

        {/* Sticky Global Cash / UPI / Card + 1-Tap Switch */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-200 bg-[#F4F7FA] p-1">
            {(
              [
                { id: "CASH", label: "Cash", icon: Banknote },
                { id: "UPI", label: "UPI", icon: Smartphone },
                { id: "CARD", label: "Card", icon: CreditCard },
              ] as const
            ).map((pm) => {
              const Icon = pm.icon;
              const active = paymentMethod === pm.id;
              return (
                <button
                  key={pm.id}
                  type="button"
                  onClick={() => setPaymentMethod(pm.id)}
                  className={`flex h-9 items-center gap-1 rounded-md px-3 text-xs font-bold transition ${
                    active
                      ? "bg-[#172B4D] text-white shadow-sm"
                      : "text-[#172B4D] hover:bg-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 text-[#16B8A6]" />
                  {pm.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() =>
              setPrefs((p) => ({ ...p, instantOneTapSale: !p.instantOneTapSale }))
            }
            className={`flex h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition ${
              prefs.instantOneTapSale
                ? "border-[#16B8A6] bg-[#16B8A6]/15 text-[#172B4D]"
                : "border-slate-300 bg-white text-slate-600"
            }`}
          >
            <Zap
              className={`h-4 w-4 ${
                prefs.instantOneTapSale ? "fill-[#16B8A6] text-[#16B8A6]" : "text-slate-400"
              }`}
            />
            {prefs.instantOneTapSale ? "1-Tap Sell: ON" : "Cart Mode"}
          </button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowMacroHelp((v) => !v)}
            className="h-10 border-slate-300 text-[#172B4D]"
          >
            <Keyboard className="h-4 w-4 text-[#16B8A6]" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowSettings((v) => !v)}
            className="h-10 border-slate-300 text-[#172B4D]"
          >
            <Settings2 className="h-4 w-4 text-[#16B8A6]" />
          </Button>
        </div>
      </div>

      {/* Shortcuts Guide */}
      {showMacroHelp ? (
        <Card className="border-[#172B4D]/20 bg-white">
          <CardContent className="grid gap-3 p-4 text-xs text-slate-700 sm:grid-cols-3">
            <div>
              <p className="font-semibold text-[#172B4D]">Fast Keyboard Keys</p>
              <p className="mt-1">
                Press <kbd className="rounded bg-slate-100 px-1.5 py-0.5">Alt+1..7</kbd> to switch
                tabs.
              </p>
            </div>
            <div>
              <p className="font-semibold text-[#172B4D]">1-Key Item Shortcuts (F1–F6)</p>
              <p className="mt-1">
                Press <kbd className="rounded bg-slate-100 px-1.5 py-0.5">F1–F6</kbd> for your top 6
                favourite items in 1 click.
              </p>
            </div>
            <div>
              <p className="font-semibold text-[#172B4D]">Direct Barcode Gun</p>
              <p className="mt-1">
                Point your scanner gun and beep directly on this screen — no extra click needed.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Defaults Panel */}
      {showSettings ? (
        <Card className="border-[#16B8A6]/40 bg-white">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-[#172B4D]">
              Shop Preferences &amp; Shortcut Keys
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#172B4D]">Default Payment Method</label>
              <div className="flex gap-1.5">
                {(["CASH", "UPI", "CARD"] as const).map((pm) => (
                  <Button
                    key={pm}
                    type="button"
                    size="sm"
                    variant={prefs.defaultPaymentMethod === pm ? "default" : "outline"}
                    onClick={() => {
                      setPrefs((p) => ({ ...p, defaultPaymentMethod: pm }));
                      setPaymentMethod(pm);
                    }}
                    className={
                      prefs.defaultPaymentMethod === pm
                        ? "bg-[#16B8A6] text-white"
                        : "border-slate-300"
                    }
                  >
                    {pm}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[#172B4D]">Default Expense Category</label>
              <select
                value={prefs.defaultExpenseCategoryId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setPrefs((p) => ({ ...p, defaultExpenseCategoryId: nextId }));
                  setExpenseCategoryId(nextId);
                }}
                className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs"
              >
                {initialData.expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[#172B4D]">Default Stock Action</label>
              <select
                value={prefs.defaultStockMovementType}
                onChange={(e) => {
                  const next = e.target.value as QuickStockMovementType;
                  setPrefs((p) => ({ ...p, defaultStockMovementType: next }));
                  setStockMovementType(next);
                }}
                className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs"
              >
                <option value="ADJUSTMENT_IN">Add Stock (+)</option>
                <option value="ADJUSTMENT_OUT">Reduce Stock (-)</option>
                <option value="DAMAGE_WRITE_OFF">Damaged Items</option>
                <option value="EXPIRY_WRITE_OFF">Expired Items</option>
              </select>
            </div>

            <div className="flex items-end">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172B4D]">
                <input
                  type="checkbox"
                  checked={prefs.rememberLastContext}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, rememberLastContext: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#16B8A6]"
                />
                Remember last customer & supplier
              </label>
            </div>

            <div className="md:col-span-4">
              <label className="text-xs font-medium text-[#172B4D]">
                Shortcut Keys (F1–F6)
              </label>
              <div className="mt-1.5 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {MACRO_KEYS.map((key, idx) => (
                  <div key={key} className="space-y-1">
                    <span className="text-[11px] font-bold text-[#172B4D]">{key}</span>
                    <select
                      value={prefs.macroSlots[key] ?? favouriteProducts[idx]?.id ?? ""}
                      onChange={(e) =>
                        setPrefs((p) => ({
                          ...p,
                          macroSlots: { ...p.macroSlots, [key]: e.target.value },
                        }))
                      }
                      className="h-8 w-full rounded border border-slate-300 bg-white px-1.5 text-xs"
                    >
                      <option value="">Auto Favourite #{idx + 1}</option>
                      {initialData.products.map((prod) => (
                        <option key={prod.id} value={prod.id}>
                          {prod.name} (₹{prod.sellingPrice})
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Clean Rush Counter Tabs: 3 Primary Mega-Cards + "More Options" */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {PRIMARY_MODES.map((card) => {
          const Icon = card.icon;
          const allowed = isModeAllowed(card.mode);
          const isActive = activeMode === card.mode;
          return (
            <button
              key={card.mode}
              type="button"
              disabled={!allowed}
              onClick={() => handleSelectMode(card.mode)}
              className={`flex min-h-[78px] items-center gap-3 rounded-xl border p-3 text-left transition-all ${
                isActive
                  ? "border-[#16B8A6] bg-[#172B4D] text-white shadow-md ring-2 ring-[#16B8A6]/40"
                  : allowed
                    ? "border-slate-200 bg-white text-[#172B4D] hover:border-[#16B8A6]/60 hover:bg-[#16B8A6]/5"
                    : "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 opacity-60"
              }`}
            >
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  isActive ? "bg-[#16B8A6] text-white" : "bg-[#F4F7FA] text-[#172B4D]"
                }`}
              >
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-bold leading-tight">{card.title}</div>
                <div
                  className={`mt-0.5 truncate text-[11px] ${
                    isActive ? "text-slate-200" : "text-slate-500"
                  }`}
                >
                  {card.subtitle}
                </div>
              </div>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setShowMoreModes((v) => !v)}
          className={`flex min-h-[78px] items-center justify-between rounded-xl border p-3 text-left transition ${
            SECONDARY_MODES.some((m) => m.mode === activeMode) || showMoreModes
              ? "border-[#16B8A6] bg-[#16B8A6]/10 text-[#172B4D]"
              : "border-slate-200 bg-white text-[#172B4D] hover:border-[#16B8A6]/60"
          }`}
        >
          <div>
            <div className="text-sm font-bold">More Options</div>
            <div className="text-[11px] text-slate-500">Expense · Buying · Stock · Voice</div>
          </div>
          {showMoreModes ? (
            <ChevronUp className="h-5 w-5 shrink-0 text-[#16B8A6]" />
          ) : (
            <ChevronDown className="h-5 w-5 shrink-0 text-slate-500" />
          )}
        </button>
      </div>

      {/* Collapsible Secondary Tools */}
      {showMoreModes ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {SECONDARY_MODES.map((card) => {
            const Icon = card.icon;
            const allowed = isModeAllowed(card.mode);
            const isActive = activeMode === card.mode;
            return (
              <button
                key={card.mode}
                type="button"
                disabled={!allowed}
                onClick={() => handleSelectMode(card.mode)}
                className={`flex min-h-[68px] items-center gap-2.5 rounded-xl border p-2.5 text-left transition ${
                  isActive
                    ? "border-[#16B8A6] bg-[#172B4D] text-white"
                    : allowed
                      ? "border-slate-200 bg-white text-[#172B4D] hover:border-[#16B8A6]/60"
                      : "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 opacity-60"
                }`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    isActive ? "bg-[#16B8A6] text-white" : "bg-[#F4F7FA] text-[#172B4D]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold">{card.title}</div>
                  <div
                    className={`truncate text-[10px] ${
                      isActive ? "text-slate-200" : "text-slate-500"
                    }`}
                  >
                    {card.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Ambiguity / Clarification Alert */}
      {ambiguityWarning ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{ambiguityWarning}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setAmbiguityWarning(null)}
            className="h-7 text-xs"
          >
            Dismiss
          </Button>
        </div>
      ) : null}

      {/* Voice Mode */}
      {activeMode === "VOICE" ? (
        <KiranaVoiceAssistant
          mode="workspace"
          initialHistory={initialData.recentVoiceHistory}
          sampleCommands={[
            {
              label: `Cash: 2 ${favouriteProducts[0]?.name ?? "Maggi"}`,
              text: `2 ${favouriteProducts[0]?.name ?? "Maggi"} cash mein`,
              locale: "hinglish",
            },
            {
              label: `Sale: 1 ${favouriteProducts[1]?.name ?? favouriteProducts[0]?.name ?? "Milk"}`,
              text: `Ek ${favouriteProducts[1]?.name ?? favouriteProducts[0]?.name ?? "Milk"} cash mein`,
              locale: "hinglish",
            },
            {
              label: `Udhaar (${initialData.customers[0]?.name ?? "Mahesh"})`,
              text: `${initialData.customers[0]?.name ?? "Mahesh"} ke khate mein 100 rupaye jodo`,
              locale: "hinglish",
            },
            {
              label: `Paid (${initialData.customers[0]?.name ?? "Mahesh"})`,
              text: `${initialData.customers[0]?.name ?? "Mahesh"} ne 200 rupaye diye`,
              locale: "hinglish",
            },
            {
              label: "Electricity Exp.",
              text: "Aaj 500 rupaye electricity expense",
              locale: "hinglish",
            },
            { label: "Today's Sales", text: "Aaj kitni sale hui?", locale: "hi-IN" },
          ]}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* LEFT / HERO COLUMN */}
          <div className={`space-y-4 ${showCartRightColumn ? "lg:col-span-7" : "lg:col-span-12"}`}>
            {weighDrawerOpen && (activeMode === "SALE" || activeMode === "UDHAAR") ? (
              <WeighSellPanel
                products={initialData.products}
                selectedProductId={weighProductId}
                onSelectProduct={setWeighProductId}
                onClose={() => setWeighDrawerOpen(false)}
                onAddMeasuredToBill={handleAddMeasuredToBill}
              />
            ) : null}

            {showProductPanel ? (
              <Card className="border-slate-200 bg-white">
                <CardContent className="space-y-3.5 p-4">
                  {/* Search + Barcode + Walk-in/Customer Toggle */}
                  <div className="flex flex-wrap gap-2">
                    <div className="relative min-w-[200px] flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <Input
                        ref={searchInputRef}
                        value={productQuery}
                        onChange={(e) => setProductQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && productQuery.trim().length > 0) {
                            e.preventDefault();
                            const code = productQuery.trim();
                            const normalized = code.toLowerCase();
                            const exactCodeMatch = initialData.products.find(
                              (p) =>
                                (p.barcode && p.barcode.toLowerCase() === normalized) ||
                                p.sku.toLowerCase() === normalized,
                            );
                            if (exactCodeMatch || /^\d{4,}$/.test(code)) {
                              setProductQuery("");
                              void handleBarcodeDetected(code);
                              return;
                            }
                            const onlyMatch = filteredProducts[0];
                            if (filteredProducts.length === 1 && onlyMatch) {
                              setProductQuery("");
                              addProductForCurrentMode(onlyMatch);
                            }
                          }
                        }}
                        placeholder="Search item, keyword (chawal, dal) or scan barcode..."
                        className="h-11 pl-9 text-sm"
                      />
                    </div>
                    <Button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      className="h-11 bg-[#172B4D] px-3.5 text-white hover:bg-[#172B4D]/90"
                    >
                      <Barcode className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
                      Scan Barcode
                    </Button>
                    {activeMode === "SALE" ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setShowSaleCustomerPicker((v) => !v)}
                        className="h-11 border-slate-300 text-xs font-semibold text-[#172B4D]"
                      >
                        <UserCheck className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
                        {selectedCustomer ? selectedCustomer.name : "Walk-in"}
                      </Button>
                    ) : null}
                  </div>

                  {/* Live Keyword Suggestions right below the search box */}
                  {productQuery.trim().length > 0 ? (
                    <div
                      aria-label="Search suggestions"
                      className="rounded-xl border border-[#16B8A6]/50 bg-[#F4F7FA] p-2.5 shadow-sm"
                    >
                      <div className="mb-1.5 flex items-center justify-between px-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[#172B4D]">
                          Suggestions ({filteredProducts.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => setProductQuery("")}
                          className="text-[11px] font-semibold text-slate-500 hover:text-[#172B4D]"
                        >
                          Clear
                        </button>
                      </div>
                      {filteredProducts.length === 0 ? (
                        <div className="rounded-lg bg-white px-3 py-3 text-center text-xs text-slate-500">
                          No items found matching &quot;{productQuery.trim()}&quot;.
                        </div>
                      ) : (
                        <div className="grid max-h-[240px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                          {filteredProducts.map((product) => {
                            const displayPrice =
                              activeMode === "PURCHASE"
                                ? product.purchasePrice ?? product.sellingPrice
                                : product.sellingPrice;
                            return (
                              <button
                                key={product.id}
                                type="button"
                                disabled={submitting}
                                onClick={() => {
                                  addProductForCurrentMode(product);
                                  setProductQuery("");
                                }}
                                className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition hover:border-[#16B8A6] hover:bg-[#16B8A6]/5"
                              >
                                <div className="min-w-0 pr-2">
                                  <div className="truncate text-sm font-semibold text-[#172B4D]">
                                    {product.name}
                                  </div>
                                  <div className="truncate text-[11px] text-slate-500">
                                    {product.sku} · Stock: {product.onHandQty} {product.baseUnitSymbol}
                                    {product.isLoose &&
                                    (activeMode === "SALE" || activeMode === "UDHAAR") ? (
                                      <span className="ml-1 font-semibold text-[#16B8A6]">
                                        · Weigh
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                                <span className="shrink-0 rounded-md bg-[#F4F7FA] px-2 py-1 text-xs font-bold text-[#172B4D]">
                                  ₹{displayPrice}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Qty Multiplier Pill Strip */}
                  {activeMode !== "STOCK" ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F4F7FA] px-3 py-2">
                      <span className="text-xs font-semibold text-[#172B4D]">
                        Qty per tap:
                      </span>
                      <div className="flex gap-1.5">
                        {MULTIPLIERS.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setQtyMultiplier(m)}
                            className={`h-8 min-w-[40px] rounded-md px-2.5 text-xs font-bold transition ${
                              qtyMultiplier === m
                                ? "bg-[#16B8A6] text-white shadow-sm"
                                : "border border-slate-300 bg-white text-[#172B4D] hover:border-[#16B8A6]"
                            }`}
                          >
                            ×{m}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Hero Big Favourite Tiles Grid */}
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wide text-[#172B4D]">
                        {prefs.instantOneTapSale && activeMode === "SALE" && cartLines.length === 0
                          ? `1-Tap Fast Items (${qtyMultiplier}× ${paymentMethod})`
                          : "Fast Pick Items"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowCatalogueList((v) => !v)}
                        className="text-xs font-semibold text-[#16B8A6] hover:underline"
                      >
                        {showCatalogueList
                          ? "Hide All Items"
                          : `Show All Items (${initialData.products.length})`}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
                      {favouriteProducts.map((product, idx) => {
                        const isPinned = prefs.pinnedProductIds.includes(product.id);
                        const macroBadge = idx < 6 ? `F${idx + 1}` : null;
                        const displayPrice =
                          activeMode === "PURCHASE"
                            ? product.purchasePrice ?? product.sellingPrice
                            : product.sellingPrice;
                        return (
                          <div
                            key={product.id}
                            className="relative flex min-h-[86px] flex-col justify-between rounded-xl border border-slate-200 bg-[#F4F7FA] p-3 transition hover:border-[#16B8A6] hover:bg-[#16B8A6]/5 active:scale-[0.98]"
                          >
                            <button
                              type="button"
                              aria-label={`Pin ${product.name}`}
                              onClick={() => togglePinProduct(product.id)}
                              className="absolute right-2 top-2 rounded p-1 text-slate-400 hover:text-amber-500"
                            >
                              <Star
                                className={`h-3.5 w-3.5 ${
                                  isPinned ? "fill-amber-400 text-amber-500" : ""
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => addProductForCurrentMode(product)}
                              className="flex h-full flex-col justify-between pr-5 text-left"
                            >
                              <div className="flex items-start gap-1">
                                {macroBadge ? (
                                  <span className="mt-0.5 shrink-0 rounded bg-[#172B4D] px-1 py-0.5 text-[9px] font-bold text-white">
                                    {macroBadge}
                                  </span>
                                ) : null}
                                <span className="line-clamp-2 text-sm font-bold leading-tight text-[#172B4D]">
                                  {product.name}
                                </span>
                              </div>
                              <div className="mt-2 flex items-baseline justify-between">
                                <span className="text-base font-extrabold text-[#16B8A6]">
                                  ₹{displayPrice}
                                </span>
                                <span className="text-[11px] font-medium text-slate-500">
                                  {product.onHandQty} {product.baseUnitSymbol}
                                  {product.isLoose &&
                                  (activeMode === "SALE" || activeMode === "UDHAAR") ? (
                                    <span className="ml-1 font-semibold text-[#16B8A6]">
                                      · Weigh
                                    </span>
                                  ) : null}
                                </span>
                              </div>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Compact Recently Used */}
                  {recentProducts.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="mr-1 text-[11px] font-semibold uppercase text-slate-500">
                        Recent:
                      </span>
                      {recentProducts.map((product) => (
                        <Button
                          key={product.id}
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={submitting}
                          onClick={() => addProductForCurrentMode(product)}
                          className="h-8 border-[#16B8A6]/40 bg-white px-2.5 text-xs text-[#172B4D] hover:bg-[#16B8A6]/10"
                        >
                          {product.name} · ₹{product.sellingPrice}
                        </Button>
                      ))}
                    </div>
                  ) : null}

                  {/* Full Catalogue List (only shown when toggled via Show All Items) */}
                  {showCatalogueList && productQuery.trim().length === 0 ? (
                    <div className="border-t border-slate-100 pt-3">
                      <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        All Items ({initialData.products.length})
                      </div>
                      <div className="grid max-h-[250px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                        {initialData.products.map((product) => (
                          <button
                            key={product.id}
                            type="button"
                            disabled={submitting}
                            onClick={() => addProductForCurrentMode(product)}
                            className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-left transition hover:border-[#16B8A6] hover:bg-[#16B8A6]/5"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="truncate text-sm font-semibold text-[#172B4D]">
                                {product.name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {product.sku} · Stock: {product.onHandQty} {product.baseUnitSymbol}
                              </div>
                            </div>
                            <span className="shrink-0 rounded-md bg-[#F4F7FA] px-2 py-1 text-xs font-bold text-[#172B4D]">
                              ₹
                              {activeMode === "PURCHASE"
                                ? product.purchasePrice ?? product.sellingPrice
                                : product.sellingPrice}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}

            {/* EXPENSE quick picker */}
            {activeMode === "EXPENSE" ? (
              <Card className="border-slate-200 bg-white">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base text-[#172B4D]">
                    1-Tap Expense Category & Common Amounts
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {initialData.expenseCategories.map((cat) => {
                      const active = expenseCategoryId === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setExpenseCategoryId(cat.id)}
                          className={`min-h-[54px] rounded-xl border px-3 py-2 text-left text-sm font-semibold transition ${
                            active
                              ? "border-[#16B8A6] bg-[#172B4D] text-white"
                              : "border-slate-200 bg-[#F4F7FA] text-[#172B4D] hover:border-[#16B8A6]"
                          }`}
                        >
                          {cat.name}
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <label className="text-xs text-slate-600">Quick Amount Presets (₹)</label>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {EXPENSE_PRESET_AMOUNTS.map((amt) => (
                        <Button
                          key={amt}
                          type="button"
                          variant={expenseAmount === amt ? "default" : "outline"}
                          onClick={() => setExpenseAmount(amt)}
                          className={`h-11 min-w-[78px] text-sm font-bold ${
                            expenseAmount === amt
                              ? "bg-[#16B8A6] text-white"
                              : "border-slate-300 text-[#172B4D]"
                          }`}
                        >
                          ₹{amt}
                        </Button>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : null}

            {/* CUSTOMER picker */}
            {showCustomerPanel ? (
              <Card className="border-slate-200 bg-white">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm text-[#172B4D]">
                    <span>
                      {activeMode === "SALE"
                        ? "Customer (Optional — leave Walk-in for instant bill)"
                        : "Select Customer (Required)"}
                    </span>
                    {selectedCustomer ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedCustomerId("")}
                        className="h-7 text-xs text-slate-500"
                      >
                        Clear ({selectedCustomer.name})
                      </Button>
                    ) : null}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input
                      value={customerQuery}
                      onChange={(e) => setCustomerQuery(e.target.value)}
                      placeholder="Search customer by name or phone..."
                      className="h-10 pl-9 text-sm"
                    />
                  </div>
                  <div className="grid max-h-[210px] grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                    {filteredCustomers.map((customer) => {
                      const active = selectedCustomerId === customer.id;
                      const bal = Number(customer.currentBalance);
                      return (
                        <button
                          key={customer.id}
                          type="button"
                          onClick={() => {
                            setSelectedCustomerId(customer.id);
                            setAmbiguityWarning(null);
                            if (activeMode === "REPAYMENT" && bal > 0 && !repaymentAmount) {
                              setRepaymentAmount(customer.currentBalance);
                            }
                          }}
                          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-left transition ${
                            active
                              ? "border-[#16B8A6] bg-[#172B4D] text-white"
                              : "border-slate-200 bg-[#F4F7FA] text-[#172B4D] hover:border-[#16B8A6]"
                          }`}
                        >
                          <div className="min-w-0 pr-2">
                            <div className="truncate text-sm font-bold">{customer.name}</div>
                            <div
                              className={`text-[11px] ${
                                active ? "text-slate-300" : "text-slate-500"
                              }`}
                            >
                              {customer.phone ?? "No phone"}
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div
                              className={`text-xs font-bold ${
                                bal > 0
                                  ? active
                                    ? "text-[#16B8A6]"
                                    : "text-rose-600"
                                  : "text-emerald-600"
                              }`}
                            >
                              ₹{customer.currentBalance}
                            </div>
                            <div
                              className={`text-[10px] ${
                                active ? "text-slate-300" : "text-slate-500"
                              }`}
                            >
                              {bal > 0 ? "Udhaar Due" : "Settled"}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ) : null}
          </div>

          {/* RIGHT COLUMN: Cart / Secondary Form + Batch Queue */}
          {showCartRightColumn ? (
            <div className="space-y-4 lg:col-span-5">
              <Card className="border-[#172B4D]/20 bg-white shadow-sm">
                <CardHeader className="border-b border-slate-100 pb-3">
                  <CardTitle className="flex items-center justify-between text-base text-[#172B4D]">
                    <div className="flex items-center gap-2">
                      <span>{ALL_MODES.find((c) => c.mode === activeMode)?.title ?? "Quick Entry"}</span>
                      {activeHeldSaleId && (activeMode === "SALE" || activeMode === "UDHAAR") ? (
                        <Badge
                          variant="outline"
                          className="border-amber-300 bg-amber-50 text-[10px] font-semibold text-amber-800"
                        >
                          Resumed Hold
                          <button
                            type="button"
                            aria-label="Detach resumed held bill"
                            onClick={() => setActiveHeldSaleId(null)}
                            className="ml-1 inline-flex hover:text-rose-700"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </Badge>
                      ) : null}
                    </div>
                    <Badge className="bg-[#16B8A6]/15 text-[#172B4D] hover:bg-[#16B8A6]/20">
                      {activeMode === "SALE" || activeMode === "UDHAAR" || activeMode === "PURCHASE"
                        ? `${cartLines.length} item(s)`
                        : "Single Entry"}
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4">
                  {/* SALE / UDHAAR / PURCHASE Cart */}
                  {activeMode === "SALE" || activeMode === "UDHAAR" || activeMode === "PURCHASE" ? (
                    <>
                      {activeMode === "PURCHASE" ? (
                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-[#172B4D]">Supplier</label>
                          <select
                            value={selectedSupplierId}
                            onChange={(e) => setSelectedSupplierId(e.target.value)}
                            className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-[#172B4D]"
                          >
                            <option value="">Select supplier...</option>
                            {initialData.suppliers.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} {s.phone ? `(${s.phone})` : ""}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}

                      {cartLines.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-300 bg-[#F4F7FA] p-6 text-center text-sm text-slate-500">
                          {activeMode === "SALE" && prefs.instantOneTapSale
                            ? "1-Tap Rush Mode is ON — tap any Favourite tile on the left to sell instantly, or turn 1-Tap OFF to build a multi-item cart."
                            : "Tap a product tile, press F1–F6, or scan a barcode to add items."}
                        </div>
                      ) : (
                        <div className="max-h-[300px] space-y-2 overflow-y-auto pr-1">
                          {cartLines.map((line) => {
                            const product = productById.get(line.productId);
                            return (
                              <div
                                key={line.lineKey}
                                className="rounded-xl border border-slate-200 bg-[#F4F7FA] p-3"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="truncate text-sm font-bold text-[#172B4D]">
                                      {line.productName}
                                    </div>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                                      <span>@ ₹{line.unitPrice}</span>
                                      {product && product.units.length > 1 ? (
                                        <select
                                          value={line.unitId}
                                          onChange={(e) =>
                                            changeCartLineUnit(line.lineKey, e.target.value)
                                          }
                                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs"
                                        >
                                          {product.units.map((u) => (
                                            <option key={u.unitId} value={u.unitId}>
                                              {u.symbol}
                                            </option>
                                          ))}
                                        </select>
                                      ) : (
                                        <span>/ {line.unitSymbol}</span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <span className="text-sm font-bold text-[#172B4D]">
                                      ₹{formatFixedMoney(line.qty * Number(line.unitPrice))}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={`Remove ${line.productName}`}
                                      onClick={() => adjustCartLineQty(line.lineKey, -line.qty)}
                                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  </div>
                                </div>

                                <div className="mt-2.5 flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      onClick={() => adjustCartLineQty(line.lineKey, -1)}
                                      className="h-10 w-10 border-slate-300 bg-white p-0 text-[#172B4D]"
                                    >
                                      <Minus className="h-4 w-4" />
                                    </Button>
                                    <span className="min-w-[42px] text-center text-base font-bold text-[#172B4D]">
                                      {line.qty}
                                    </span>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      onClick={() => adjustCartLineQty(line.lineKey, 1)}
                                      className="h-10 w-10 border-slate-300 bg-white p-0 text-[#172B4D]"
                                    >
                                      <Plus className="h-4 w-4" />
                                    </Button>
                                  </div>

                                  <div className="flex items-center gap-1">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() => adjustCartLineQty(line.lineKey, 5)}
                                      className="h-9 border-slate-300 bg-white px-2.5 text-xs font-bold text-[#172B4D]"
                                    >
                                      +5
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() => adjustCartLineQty(line.lineKey, 10)}
                                      className="h-9 border-slate-300 bg-white px-2.5 text-xs font-bold text-[#172B4D]"
                                    >
                                      +10
                                    </Button>
                                  </div>
                                </div>

                                {activeMode === "PURCHASE" &&
                                (product?.trackBatches || product?.trackExpiry) ? (
                                  <div className="mt-2 grid grid-cols-2 gap-2">
                                    {product.trackBatches ? (
                                      <Input
                                        placeholder="Batch No.*"
                                        value={line.batchNumber}
                                        onChange={(e) =>
                                          setCartLines((prev) =>
                                            prev.map((item) =>
                                              item.lineKey === line.lineKey
                                                ? { ...item, batchNumber: e.target.value }
                                                : item,
                                            ),
                                          )
                                        }
                                        className="h-8 bg-white text-xs"
                                      />
                                    ) : null}
                                    {product.trackExpiry ? (
                                      <Input
                                        type="date"
                                        value={line.expiryDate}
                                        onChange={(e) =>
                                          setCartLines((prev) =>
                                            prev.map((item) =>
                                              item.lineKey === line.lineKey
                                                ? { ...item, expiryDate: e.target.value }
                                                : item,
                                            ),
                                          )
                                        }
                                        className="h-8 bg-white text-xs"
                                      />
                                    ) : null}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {activeMode === "PURCHASE" ? (
                        <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-[#F4F7FA] p-2.5 text-xs font-medium text-[#172B4D]">
                          <input
                            type="checkbox"
                            checked={purchasePaidNow}
                            onChange={(e) => setPurchasePaidNow(e.target.checked)}
                            className="h-4 w-4 accent-[#16B8A6]"
                          />
                          Mark supplier paid immediately via {paymentMethod}
                        </label>
                      ) : null}

                      {activeMode === "UDHAAR" && cartLines.length > 0 ? (
                        <div className="space-y-2 rounded-lg border border-[#16B8A6]/35 bg-[#F4F7FA] p-3">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor="udhaar-paid-now"
                              className="text-xs font-semibold text-[#172B4D]"
                            >
                              Paid Now (Optional · via {paymentMethod})
                            </label>
                            {udhaarPaidNow ? (
                              <button
                                type="button"
                                onClick={() => setUdhaarPaidNow("")}
                                className="text-[11px] font-medium text-slate-500 hover:text-[#172B4D]"
                              >
                                Full Udhaar
                              </button>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-2">
                            <Input
                              id="udhaar-paid-now"
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0 (Full Udhaar)"
                              value={udhaarPaidNow}
                              onChange={(e) => setUdhaarPaidNow(e.target.value)}
                              className="h-9 bg-white text-sm font-semibold text-[#172B4D]"
                            />
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {["50", "100", "200", "500"].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => setUdhaarPaidNow(amt)}
                                className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                                  udhaarPaidNow === amt
                                    ? "border-[#16B8A6] bg-[#16B8A6] text-white"
                                    : "border-slate-200 bg-white text-[#172B4D] hover:border-[#16B8A6]"
                                }`}
                              >
                                ₹{amt}
                              </button>
                            ))}
                          </div>
                          {!udhaarSplit.ok && udhaarSplit.errorMessage ? (
                            <p className="text-xs font-medium text-red-600">
                              {udhaarSplit.errorMessage}
                            </p>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="rounded-xl bg-[#172B4D] p-3.5 text-white">
                        <div className="flex items-center justify-between text-xs text-slate-300">
                          <span>
                            {activeMode === "UDHAAR"
                              ? `Customer: ${selectedCustomer?.name ?? "Not selected"}`
                              : activeMode === "PURCHASE"
                                ? "Purchase Bill Total"
                                : `Payment: ${paymentMethod}`}
                          </span>
                          <span>GST: ₹{cartTotals.taxAmount}</span>
                        </div>
                        <div className="mt-1 flex items-baseline justify-between">
                          <span className="text-sm font-medium text-slate-200">Total Amount</span>
                          <span className="text-2xl font-extrabold text-[#16B8A6]">
                            <MoneyDisplay amount={cartTotals.grandTotal} />
                          </span>
                        </div>
                        {activeMode === "UDHAAR" &&
                        cartLines.length > 0 &&
                        udhaarSplit.ok &&
                        Number(udhaarSplit.paidAmount) > 0 ? (
                          <div className="mt-2 flex items-center justify-between border-t border-white/15 pt-2 text-xs">
                            <span className="text-slate-300">
                              Paid ({paymentMethod}): ₹{udhaarSplit.paidAmount}
                            </span>
                            <span className="font-bold text-[#16B8A6]">
                              Added to Khata: ₹{udhaarSplit.creditAmount}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : null}

                  {/* EXPENSE form */}
                  {activeMode === "EXPENSE" ? (
                    <div className="space-y-3">
                      <div>
                        <label className="text-xs font-semibold text-[#172B4D]">Amount (₹)</label>
                        <Input
                          type="number"
                          min="1"
                          step="1"
                          value={expenseAmount}
                          onChange={(e) => setExpenseAmount(e.target.value)}
                          className="mt-1 h-12 text-xl font-bold text-[#172B4D]"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-[#172B4D]">
                          Note (Optional)
                        </label>
                        <Input
                          value={expenseNotes}
                          onChange={(e) => setExpenseNotes(e.target.value)}
                          placeholder="e.g., Shop electricity bill / auto rickshaw"
                          className="mt-1 h-10 text-sm"
                        />
                      </div>
                    </div>
                  ) : null}

                  {/* REPAYMENT form */}
                  {activeMode === "REPAYMENT" ? (
                    <div className="space-y-3">
                      <div className="rounded-lg bg-[#F4F7FA] p-3 text-sm">
                        <div className="text-xs text-slate-500">Customer</div>
                        <div className="font-bold text-[#172B4D]">
                          {selectedCustomer
                            ? `${selectedCustomer.name} (Due: ₹${selectedCustomer.currentBalance})`
                            : "Select a customer on the left"}
                        </div>
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-[#172B4D]">
                          Amount Received (₹)
                        </label>
                        <Input
                          type="number"
                          min="1"
                          step="1"
                          value={repaymentAmount}
                          onChange={(e) => setRepaymentAmount(e.target.value)}
                          placeholder="Enter amount"
                          className="mt-1 h-12 text-xl font-bold text-[#172B4D]"
                        />
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {REPAYMENT_PRESET_AMOUNTS.map((amt) => (
                            <Button
                              key={amt}
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setRepaymentAmount(amt)}
                              className="h-9 border-slate-300 text-xs font-bold"
                            >
                              ₹{amt}
                            </Button>
                          ))}
                          {selectedCustomer && Number(selectedCustomer.currentBalance) > 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => setRepaymentAmount(selectedCustomer.currentBalance)}
                              className="h-9 bg-[#16B8A6]/15 text-xs font-bold text-[#172B4D] hover:bg-[#16B8A6]/25"
                            >
                              Full ₹{selectedCustomer.currentBalance}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      <Input
                        value={repaymentNotes}
                        onChange={(e) => setRepaymentNotes(e.target.value)}
                        placeholder="Optional note (e.g., GPay verified)"
                        className="h-10 text-sm"
                      />
                    </div>
                  ) : null}

                  {/* STOCK ADJUSTMENT form */}
                  {activeMode === "STOCK" ? (
                    <div className="space-y-3">
                      <div className="rounded-lg bg-[#F4F7FA] p-3">
                        <div className="text-xs text-slate-500">Selected Product</div>
                        <div className="text-sm font-bold text-[#172B4D]">
                          {selectedStockProduct
                            ? `${selectedStockProduct.name} (On hand: ${selectedStockProduct.onHandQty} ${selectedStockProduct.baseUnitSymbol})`
                            : "Pick any product from the left"}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { id: "ADJUSTMENT_IN", label: "+ Add Stock" },
                            { id: "ADJUSTMENT_OUT", label: "- Reduce Stock" },
                            { id: "DAMAGE_WRITE_OFF", label: "Damaged / Spillage" },
                            { id: "EXPIRY_WRITE_OFF", label: "Expired Stock" },
                          ] as const
                        ).map((opt) => (
                          <Button
                            key={opt.id}
                            type="button"
                            variant={stockMovementType === opt.id ? "default" : "outline"}
                            onClick={() => setStockMovementType(opt.id)}
                            className={`h-11 text-xs font-bold ${
                              stockMovementType === opt.id
                                ? "bg-[#172B4D] text-white"
                                : "border-slate-300 text-[#172B4D]"
                            }`}
                          >
                            {opt.label}
                          </Button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setStockQty((q) => Math.max(0.001, Number((q - 1).toFixed(3))))}
                          className="h-11 w-11 p-0"
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <div className="flex items-center gap-1.5">
                          <Input
                            aria-label="Stock adjustment quantity"
                            type="number"
                            min="0.001"
                            step="0.001"
                            value={stockQty}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              setStockQty(Number.isFinite(n) && n >= 0 ? n : 0);
                            }}
                            className="h-11 w-24 text-center text-lg font-extrabold text-[#172B4D]"
                          />
                          {selectedStockProduct && selectedStockProduct.units.length > 0 ? (
                            <select
                              aria-label="Stock adjustment unit"
                              value={stockUnitId}
                              onChange={(e) => setStockUnitId(e.target.value)}
                              className="h-11 rounded-md border border-slate-300 bg-white px-2 text-xs font-bold text-[#172B4D]"
                            >
                              {selectedStockProduct.units.map((u) => (
                                <option key={u.unitId} value={u.unitId}>
                                  {u.symbol}
                                </option>
                              ))}
                            </select>
                          ) : null}
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setStockQty((q) => Number((q + 1).toFixed(3)))}
                          className="h-11 w-11 p-0"
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setStockQty((q) => Number((q + 5).toFixed(3)))}
                          className="h-11 px-3 text-xs font-bold"
                        >
                          +5
                        </Button>
                      </div>

                      <Input
                        value={stockReason}
                        onChange={(e) => setStockReason(e.target.value)}
                        placeholder="Audit reason (required)"
                        className="h-10 text-sm"
                      />
                    </div>
                  ) : null}

                  {/* Primary Commit & Hold / Batch Buttons */}
                  <div
                    className={
                      activeMode === "REPAYMENT"
                        ? "grid grid-cols-1 gap-2"
                        : "grid grid-cols-1 gap-2 sm:grid-cols-2"
                    }
                  >
                    <Button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleCommitNow()}
                      className="h-12 bg-[#16B8A6] text-base font-bold text-white hover:bg-[#13a090]"
                    >
                      <Send className="mr-2 h-4 w-4" />
                      {submitting
                        ? "Saving..."
                        : activeMode === "REPAYMENT"
                          ? "Save Payment"
                          : "Save Bill"}
                    </Button>
                    {activeMode === "SALE" || activeMode === "UDHAAR" ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={submitting || holdingBill || cartLines.length === 0}
                        onClick={() => void handleHoldCurrentBill()}
                        className="h-12 border-amber-300 bg-amber-50/50 text-sm font-bold text-[#172B4D] hover:bg-amber-100/70"
                      >
                        <PauseCircle className="mr-2 h-4 w-4 text-amber-600" />
                        {holdingBill
                          ? "Holding..."
                          : `Hold Bill${heldBills.length > 0 ? ` (${heldBills.length})` : ""}`}
                      </Button>
                    ) : activeMode !== "REPAYMENT" ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={submitting}
                        onClick={handleAddToBatchQueue}
                        className="h-12 border-[#172B4D]/30 text-sm font-bold text-[#172B4D] hover:bg-[#172B4D]/5"
                      >
                        <Layers className="mr-2 h-4 w-4 text-[#16B8A6]" />
                        Add to List ({batchQueue.filter((b) => b.status !== "POSTED").length})
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>

              {/* Held Bills (Pause & Resume Customer Carts) */}
              {heldBills.length > 0 ? (
                <Card className="border-amber-300/70 bg-white">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center justify-between text-sm font-bold text-[#172B4D]">
                      <span className="flex items-center gap-2">
                        <PauseCircle className="h-4 w-4 text-amber-600" />
                        Held Bills ({heldBills.length})
                      </span>
                      <span className="text-[11px] font-normal text-slate-500">
                        Tap Resume to finish billing
                      </span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 p-3 pt-0">
                    {heldBills.map((held) => {
                      const isResumedNow = activeHeldSaleId === held.id;
                      const previewNames = held.items
                        .slice(0, 2)
                        .map((i) => `${Number(i.unitQty)}× ${i.productName}`)
                        .join(", ");
                      const extraCount = held.items.length > 2 ? ` +${held.items.length - 2}` : "";
                      return (
                        <div
                          key={held.id}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                            isResumedNow
                              ? "border-[#16B8A6] bg-[#16B8A6]/10"
                              : "border-slate-200 bg-[#F4F7FA]"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 font-bold text-[#172B4D]">
                              <span className="truncate">
                                {held.customerName ?? "Walk-in Customer"}
                              </span>
                              {isResumedNow ? (
                                <Badge className="bg-[#16B8A6] px-1.5 py-0 text-[10px] text-white">
                                  In Cart
                                </Badge>
                              ) : null}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">
                              {held.items.length} item(s): {previewNames}
                              {extraCount}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="font-extrabold text-[#172B4D]">
                              ₹{held.grandTotal}
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => handleResumeHeldBill(held)}
                              className="h-7 bg-[#16B8A6] px-2.5 text-xs font-bold text-white hover:bg-[#13a090]"
                            >
                              <Play className="mr-1 h-3 w-3" />
                              Resume
                            </Button>
                            <button
                              type="button"
                              onClick={() => void handleDiscardHeldBill(held.id)}
                              aria-label="Discard held bill"
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>
              ) : null}

              {/* Saved List / Batch Queue */}
              {batchQueue.length > 0 ? (
                <Card className="border-[#16B8A6]/40 bg-white">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-bold text-[#172B4D]">
                      <Layers className="h-4 w-4 text-[#16B8A6]" />
                      Saved List ({batchQueue.length})
                    </CardTitle>
                    <div className="flex gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setBatchQueue((prev) => prev.filter((item) => item.status !== "POSTED"))
                        }
                        className="h-7 text-xs text-slate-500"
                      >
                        Clear Saved
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          batchSubmitting || batchQueue.every((item) => item.status === "POSTED")
                        }
                        onClick={() => void handleExecuteBatch()}
                        className="h-8 bg-[#172B4D] text-xs font-bold text-white hover:bg-[#172B4D]/90"
                      >
                        <PackageCheck className="mr-1.5 h-3.5 w-3.5 text-[#16B8A6]" />
                        {batchSubmitting
                          ? "Saving All..."
                          : `Save All (${batchQueue.filter((b) => b.status !== "POSTED").length})`}
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 p-3 pt-0">
                    {batchQueue.map((op) => (
                      <div
                        key={op.clientOpId}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-[#F4F7FA] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="flex items-center gap-1.5 font-semibold text-[#172B4D]">
                            <Badge variant="outline" className="text-[10px]">
                              {op.kind}
                            </Badge>
                            <span className="truncate">{op.label}</span>
                          </div>
                          {op.errorMessage ? (
                            <div className="mt-0.5 text-[11px] text-rose-600">{op.errorMessage}</div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-bold text-[#172B4D]">{op.amountLabel}</span>
                          {op.status === "POSTED" ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          ) : op.status === "FAILED" ? (
                            <XCircle className="h-4 w-4 text-rose-600" />
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setBatchQueue((prev) =>
                                  prev.filter((item) => item.clientOpId !== op.clientOpId),
                                )
                              }
                              aria-label="Remove queued operation"
                              className="text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {/* Today's Quick Entries & Undo */}
      {submissions.length > 0 ? (
        <Card className="border-slate-200 bg-white">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-bold text-[#172B4D]">
              <RefreshCw className="h-4 w-4 text-[#16B8A6]" />
              Today&apos;s Quick Entries ({submissions.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 p-4 pt-0">
            {submissions.map((sub) => (
              <div
                key={sub.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F4F7FA] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <Badge
                    className={
                      sub.status === "POSTED"
                        ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                        : sub.status === "REVERSED"
                          ? "bg-slate-200 text-slate-700 hover:bg-slate-200"
                          : sub.status === "FAILED"
                            ? "bg-rose-100 text-rose-800 hover:bg-rose-100"
                            : "bg-amber-100 text-amber-800 hover:bg-amber-100"
                    }
                  >
                    {sub.status === "POSTED"
                      ? "Saved"
                      : sub.status === "REVERSED"
                        ? "Cancelled"
                        : sub.status === "FAILED"
                          ? "Failed"
                          : "Saving..."}
                  </Badge>
                  <span className="font-semibold text-[#172B4D]">{sub.summary}</span>
                  {sub.documentNumber ? (
                    <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                      #{sub.documentNumber}
                    </span>
                  ) : null}
                  {sub.errorMessage ? (
                    <span className="text-rose-600">{sub.errorMessage}</span>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-bold text-[#172B4D]">{sub.amountLabel}</span>
                  <span className="text-slate-400">{sub.createdAt}</span>
                  {sub.status === "POSTED" &&
                  sub.entityId &&
                  sub.customerPhone &&
                  (sub.entityType === "SALE" || sub.entityType === "CUSTOMER_PAYMENT") ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleShareQuickWhatsApp(sub)}
                      className="h-7 border-[#16B8A6]/50 bg-white text-xs text-[#172B4D] hover:bg-[#16B8A6]/10"
                    >
                      <MessageCircle className="mr-1 h-3 w-3 text-[#16B8A6]" />
                      WhatsApp
                    </Button>
                  ) : null}
                  {sub.canUndo && sub.status === "POSTED" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={undoingId === sub.id}
                      onClick={() => void handleControlledUndo(sub)}
                      className="h-7 border-rose-300 text-xs text-rose-700 hover:bg-rose-50"
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      {undoingId === sub.id ? "Undoing..." : "Undo"}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* Floating 1-Tap Undo Toast Bar */}
      {floatingUndoTarget && floatingUndoTarget.status === "POSTED" && cartLines.length === 0 ? (
        <div className="fixed bottom-[4.5rem] left-1/2 z-40 flex w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 items-center justify-between gap-2.5 rounded-xl border border-[#16B8A6] bg-[#172B4D] px-3.5 py-2.5 text-white shadow-xl sm:w-[calc(100%-2rem)] sm:px-4 sm:py-3 md:bottom-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#16B8A6]" />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold">
                {floatingUndoTarget.summary} · {floatingUndoTarget.amountLabel}
              </div>
              <div className="text-[11px] text-slate-300">
                {floatingUndoTarget.documentNumber
                  ? `#${floatingUndoTarget.documentNumber} · `
                  : ""}
                Saved · tap Undo if wrong
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {floatingUndoTarget.entityId &&
            floatingUndoTarget.customerPhone &&
            (floatingUndoTarget.entityType === "SALE" ||
              floatingUndoTarget.entityType === "CUSTOMER_PAYMENT") ? (
              <Button
                type="button"
                size="sm"
                onClick={() => void handleShareQuickWhatsApp(floatingUndoTarget)}
                className="h-9 bg-[#16B8A6] px-3 text-xs font-bold text-white hover:bg-[#13a090]"
              >
                <MessageCircle className="mr-1 h-3.5 w-3.5" />
                WhatsApp
              </Button>
            ) : null}
            {floatingUndoTarget.canUndo ? (
              <Button
                type="button"
                size="sm"
                disabled={undoingId === floatingUndoTarget.id}
                onClick={() => void handleControlledUndo(floatingUndoTarget)}
                className="h-9 bg-rose-500 px-3 text-xs font-bold text-white hover:bg-rose-600"
              >
                <RotateCcw className="mr-1 h-3.5 w-3.5" />
                {undoingId === floatingUndoTarget.id ? "Undoing..." : "Undo"}
              </Button>
            ) : null}
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setFloatingUndoTarget(null)}
              className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Sticky Thumb-Reach Checkout Bar when Cart has items */}
      {cartLines.length > 0 &&
      (activeMode === "SALE" || activeMode === "UDHAAR" || activeMode === "PURCHASE") ? (
        <div className="fixed bottom-[4.5rem] left-1/2 z-40 flex w-[calc(100%-1.5rem)] max-w-2xl -translate-x-1/2 items-center justify-between gap-2 rounded-xl border border-[#16B8A6] bg-[#172B4D] px-3.5 py-2.5 text-white shadow-2xl sm:w-[calc(100%-2rem)] sm:gap-3 sm:px-4 sm:py-3 md:bottom-4">
          <div className="min-w-0">
            <div className="truncate text-[11px] text-slate-300 sm:text-xs">
              {cartLines.length} item(s) ·{" "}
              {activeMode === "UDHAAR"
                ? Number(udhaarSplit.paidAmount) > 0 && udhaarSplit.ok
                  ? `₹${udhaarSplit.paidAmount} ${paymentMethod} + ₹${udhaarSplit.creditAmount} Khata (${selectedCustomer?.name ?? "Select customer"})`
                  : `Udhaar (${selectedCustomer?.name ?? "Select customer"})`
                : activeMode === "PURCHASE"
                  ? "Purchase"
                  : paymentMethod}
            </div>
            <div className="text-lg font-extrabold text-[#16B8A6] sm:text-xl">
              <MoneyDisplay amount={cartTotals.grandTotal} />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setCartLines([]);
                setUdhaarPaidNow("");
                setActiveHeldSaleId(null);
              }}
              className="hidden h-10 text-xs text-slate-300 hover:bg-white/10 hover:text-white sm:inline-flex"
            >
              Clear
            </Button>
            {activeMode === "SALE" || activeMode === "UDHAAR" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={holdingBill || submitting}
                onClick={() => void handleHoldCurrentBill()}
                className="h-10 border-amber-300/60 bg-amber-400/15 px-2.5 text-xs font-bold text-amber-200 hover:bg-amber-400/25 hover:text-white sm:px-3"
              >
                <PauseCircle className="mr-1 h-3.5 w-3.5" />
                {holdingBill ? "Holding..." : "Hold"}
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={submitting}
              onClick={() => void handleCommitNow()}
              className="h-10 bg-[#16B8A6] px-3.5 text-sm font-bold text-white hover:bg-[#13a090] sm:h-11 sm:px-5"
            >
              <Send className="mr-1.5 h-4 w-4" />
              {submitting ? "Saving..." : "Save Bill"}
            </Button>
          </div>
        </div>
      ) : null}

      <BarcodeScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Scan Item Barcode"
        description="Scan with your camera, scanner gun, or pick a barcode photo."
        onDetected={(code) => void handleBarcodeDetected(code)}
      />
    </div>
  );
}
