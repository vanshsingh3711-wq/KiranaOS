"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDownUp,
  Boxes,
  ClipboardCheck,
  PackagePlus,
  ScanBarcode,
  Search,
  ShoppingCart,
  SlidersHorizontal,
} from "lucide-react";
import { BarcodeScannerDialog } from "@/components/shared/barcode-scanner-dialog";
import {
  NewStockCountDialog,
  OpeningStockDialog,
  StockAdjustmentDialog,
} from "@/components/inventory/inventory-dialogs";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocale } from "@/i18n/locale-provider";
import type { CategoryDto } from "@/modules/catalog/category.service";
import type {
  InventoryBalanceDto,
  InventoryBatchDto,
  StockMovementDto,
} from "@/modules/inventory/inventory.queries";

type TabKey = "balances" | "movements" | "batches" | "counts";

interface StockCountSummaryRow {
  id: string;
  countNumber: string;
  scopeType: string;
  category: { id: string; name: string } | null;
  status: string;
  itemCount: number;
  createdByName: string;
  approvedByName: string | null;
  reconciledAt: string | null;
  createdAt: string;
}

interface InventoryConsoleProps {
  initialBalances: InventoryBalanceDto[];
  initialSummary: {
    totalSkus: number;
    lowStockCount: number;
    outOfStockCount: number;
    totalAssetValue?: string;
  };
  initialCounts: StockCountSummaryRow[];
  categories: CategoryDto[];
  canAdjust: boolean;
  canViewCost: boolean;
}

const MOVEMENT_TYPES = [
  "OPENING_STOCK",
  "PURCHASE_IN",
  "PURCHASE_RETURN",
  "SALE_OUT",
  "SALE_RETURN",
  "SALE_CANCEL_REVERSAL",
  "ADJUSTMENT_IN",
  "ADJUSTMENT_OUT",
  "DAMAGE_WRITE_OFF",
  "EXPIRY_WRITE_OFF",
  "STOCK_COUNT_GAIN",
  "STOCK_COUNT_LOSS",
  "TRANSFER_OUT",
  "TRANSFER_IN",
] as const;

export function InventoryConsole({
  initialBalances,
  initialSummary,
  initialCounts,
  categories,
  canAdjust,
  canViewCost,
}: InventoryConsoleProps) {
  const { t } = useLocale();
  const router = useRouter();

  const [activeTab, setActiveTab] = React.useState<TabKey>("balances");
  const [balances, setBalances] = React.useState(initialBalances);
  const [summary, setSummary] = React.useState(initialSummary);
  const [movements, setMovements] = React.useState<StockMovementDto[]>([]);
  const [batches, setBatches] = React.useState<InventoryBatchDto[]>([]);
  const [counts, setCounts] = React.useState(initialCounts);

  // Filters
  const [search, setSearch] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [stockFilter, setStockFilter] = React.useState<"all" | "low" | "out">("all");
  const [movementTypeFilter, setMovementTypeFilter] = React.useState("");
  const [batchFilter, setBatchFilter] = React.useState<"all" | "expired" | "expiring">("all");
  const [loading, setLoading] = React.useState(false);

  // Scanned barcode state for quick inventory lookup or product onboarding
  const [scannerOpen, setScannerOpen] = React.useState(false);
  const [scannedLookup, setScannedLookup] = React.useState<
    | { status: "FOUND"; code: string; product: InventoryBalanceDto }
    | { status: "NOT_FOUND"; code: string }
    | null
  >(null);

  const handleInventoryBarcodeDetected = async (code: string) => {
    setSearch(code);
    try {
      const res = await fetch(`/api/v1/products/lookup?q=${encodeURIComponent(code)}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (res.ok && json.ok && json.data?.items?.length > 0) {
        const matched = json.data.items[0] as { id: string; sku: string; name: string };
        const matchedBalance =
          balances.find((b) => b.productId === matched.id) ?? null;
        if (matchedBalance) {
          setScannedLookup({ status: "FOUND", code, product: matchedBalance });
          setActiveTab("balances");
          void fetchBalances(code, categoryId, stockFilter);
          return;
        }
      }
      setScannedLookup({ status: "NOT_FOUND", code });
    } catch {
      setScannedLookup({ status: "NOT_FOUND", code });
    }
  };
  // Dialogs
  const [openingDialogOpen, setOpeningDialogOpen] = React.useState(false);
  const [adjustDialogOpen, setAdjustDialogOpen] = React.useState(false);
  const [countDialogOpen, setCountDialogOpen] = React.useState(false);
  const [preselectProduct, setPreselectProduct] = React.useState<InventoryBalanceDto | null>(null);
  const [preselectAdjustProductId, setPreselectAdjustProductId] = React.useState<string | null>(null);
  const [preselectAdjustType, setPreselectAdjustType] = React.useState<
    "DAMAGE_WRITE_OFF" | "EXPIRY_WRITE_OFF" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT" | undefined
  >(undefined);
  const [preselectBatchId, setPreselectBatchId] = React.useState<string | null>(null);

  const fetchBalances = async (
    nextSearch = search,
    nextCategory = categoryId,
    nextFilter = stockFilter,
  ) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ pageSize: "100" });
      if (nextSearch.trim()) params.set("search", nextSearch.trim());
      if (nextCategory) params.set("categoryId", nextCategory);
      if (nextFilter === "low") params.set("lowStockOnly", "true");
      if (nextFilter === "out") params.set("zeroOrOutOnly", "true");

      const res = await fetch(`/api/v1/inventory/balances?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (json.ok && json.data) {
        setBalances(json.data.items);
        setSummary(json.data.summary);
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchMovements = async (nextType = movementTypeFilter) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ pageSize: "50" });
      if (nextType) params.set("movementType", nextType);
      const res = await fetch(`/api/v1/inventory/movements?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (json.ok && Array.isArray(json.data)) {
        setMovements(json.data);
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchBatches = async (nextFilter = batchFilter) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ pageSize: "50" });
      if (nextFilter === "expired") params.set("expiredOnly", "true");
      if (nextFilter === "expiring") params.set("expiringWithinDays", "30");
      const res = await fetch(`/api/v1/inventory/batches?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (json.ok && json.data) {
        setBatches(json.data.items);
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchCounts = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/inventory/stock-counts?pageSize=30", {
        cache: "no-store",
      });
      const json = await res.json();
      if (json.ok && Array.isArray(json.data)) {
        setCounts(json.data);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleTabChange = (tab: TabKey) => {
    setActiveTab(tab);
    if (tab === "balances") void fetchBalances();
    if (tab === "movements") void fetchMovements();
    if (tab === "batches") void fetchBatches();
    if (tab === "counts") void fetchCounts();
  };

  const refreshActive = () => {
    void fetchBalances();
    if (activeTab === "movements") void fetchMovements();
    if (activeTab === "batches") void fetchBatches();
    if (activeTab === "counts") void fetchCounts();
  };

  const openAdjustForProduct = (
    prodId: string,
    type: "DAMAGE_WRITE_OFF" | "EXPIRY_WRITE_OFF" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT" = "DAMAGE_WRITE_OFF",
    batchId: string | null = null,
  ) => {
    setPreselectAdjustProductId(prodId);
    setPreselectAdjustType(type);
    setPreselectBatchId(batchId);
    setAdjustDialogOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Header & Action Buttons */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-primary">
            {t.inventory.title}
          </h1>
          <p className="text-sm text-muted-foreground">{t.inventory.subtitle}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setScannerOpen(true)}
            className="border-[#16B8A6]/40 text-navy"
          >
            <ScanBarcode className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
            Scan Barcode
          </Button>
          <Button asChild variant="outline" className="border-[#16B8A6]/40 text-navy">
            <Link href="/inventory/restocking">
              <ShoppingCart className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
              Smart Restocking
            </Link>
          </Button>
          {canAdjust ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPreselectProduct(null);
                  setOpeningDialogOpen(true);
                }}
              >
                <PackagePlus className="mr-1.5 h-4 w-4" />
                {t.inventory.openingStockBtn}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPreselectAdjustProductId(null);
                  setPreselectAdjustType("DAMAGE_WRITE_OFF");
                  setPreselectBatchId(null);
                  setAdjustDialogOpen(true);
                }}
              >
                <SlidersHorizontal className="mr-1.5 h-4 w-4" />
                {t.inventory.adjustStockBtn}
              </Button>
              <Button
                type="button"
                onClick={() => setCountDialogOpen(true)}
                className="bg-accent text-accent-foreground hover:bg-accent/90"
              >
                <ClipboardCheck className="mr-1.5 h-4 w-4" />
                {t.inventory.newCountBtn}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {/* Scanned Barcode Action Banner */}
      {scannedLookup ? (
        <Card className="border-[#16B8A6] bg-[#E6FAF7]/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
            {scannedLookup.status === "FOUND" ? (
              <>
                <div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    Barcode: {scannedLookup.code} · {scannedLookup.product.sku}
                  </span>
                  <div className="text-sm font-bold text-navy">
                    {scannedLookup.product.name} — On Hand: {scannedLookup.product.onHandQty}{" "}
                    {scannedLookup.product.baseUnit.symbol}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canAdjust ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setPreselectProduct(scannedLookup.product);
                          setOpeningDialogOpen(true);
                        }}
                        className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
                      >
                        <PackagePlus className="mr-1.5 h-3.5 w-3.5" />
                        Add Opening Stock
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setPreselectAdjustProductId(scannedLookup.product.productId);
                          setPreselectAdjustType("ADJUSTMENT_IN");
                          setPreselectBatchId(null);
                          setAdjustDialogOpen(true);
                        }}
                      >
                        <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
                        Adjust Stock (+/-)
                      </Button>
                    </>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setScannedLookup(null)}
                  >
                    Dismiss
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="text-sm font-semibold text-navy">
                    No catalog product matched barcode{" "}
                    <span className="font-mono">{scannedLookup.code}</span>
                  </div>
                  <p className="text-muted-foreground">
                    Add this product to your catalog first before receiving or adjusting inventory.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button asChild size="sm" className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
                    <Link href={`/products/new?barcode=${encodeURIComponent(scannedLookup.code)}`}>
                      Add New Product ({scannedLookup.code})
                    </Link>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setScannedLookup(null)}
                  >
                    Dismiss
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">{t.inventory.totalSkus}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-primary">
              {summary.totalSkus}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              {t.inventory.lowStockAlerts}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-amber-600">
              {summary.lowStockCount}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">{t.inventory.outOfStock}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-destructive">
              {summary.outOfStockCount}
            </p>
          </CardContent>
        </Card>

        {canViewCost && summary.totalAssetValue !== undefined ? (
          <Card>
            <CardContent className="p-4">
              <p className="text-xs font-medium text-muted-foreground">
                {t.inventory.totalAssetValue}
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-primary">
                <MoneyDisplay amount={summary.totalAssetValue} />
              </p>
            </CardContent>
          </Card>
        ) : null}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-2">
        {(
          [
            { key: "balances", label: t.inventory.tabBalances, icon: Boxes },
            { key: "movements", label: t.inventory.tabMovements, icon: ArrowDownUp },
            { key: "batches", label: t.inventory.tabBatches, icon: AlertTriangle },
            { key: "counts", label: t.inventory.tabCounts, icon: ClipboardCheck },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleTabChange(tab.key)}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${
                active
                  ? "bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground hover:bg-muted hover:text-primary"
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Stock Balances */}
      {activeTab === "balances" ? (
        <Card>
          <CardContent className="space-y-4 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    void fetchBalances(e.target.value, categoryId, stockFilter);
                  }}
                  placeholder={t.inventory.searchPlaceholder}
                  className="pl-9"
                />
              </div>

              <select
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  void fetchBalances(search, e.target.value, stockFilter);
                }}
                className="h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground"
              >
                <option value="">{t.inventory.allCategories}</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>

              <select
                value={stockFilter}
                onChange={(e) => {
                  const next = e.target.value as "all" | "low" | "out";
                  setStockFilter(next);
                  void fetchBalances(search, categoryId, next);
                }}
                className="h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground"
              >
                <option value="all">{t.inventory.tabBalances}: All</option>
                <option value="low">{t.inventory.lowStockOnly}</option>
                <option value="out">{t.inventory.outOfStockOnly}</option>
              </select>
            </div>

            {balances.length === 0 ? (
              <EmptyState
                icon={Boxes}
                title={t.common.noData}
                description="Add products first or clear filters to inspect stock balances."
              />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.inventory.product}</TableHead>
                      <TableHead>{t.inventory.category}</TableHead>
                      <TableHead className="text-right">{t.inventory.onHand}</TableHead>
                      <TableHead className="text-right">{t.inventory.minStock}</TableHead>
                      {canViewCost ? (
                        <>
                          <TableHead className="text-right">{t.inventory.wacCost}</TableHead>
                          <TableHead className="text-right">{t.inventory.assetValue}</TableHead>
                        </>
                      ) : null}
                      <TableHead>{t.inventory.status}</TableHead>
                      {canAdjust ? (
                        <TableHead className="text-right">{t.inventory.actions}</TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {balances.map((row) => (
                      <TableRow key={row.productId}>
                        <TableCell>
                          <div className="font-medium text-primary">{row.name}</div>
                          <div className="text-xs text-muted-foreground">{row.sku}</div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {row.categoryName}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums text-primary">
                          {row.onHandQty} {row.baseUnit.symbol}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {row.minStockLevel} {row.baseUnit.symbol}
                        </TableCell>
                        {canViewCost ? (
                          <>
                            <TableCell className="text-right tabular-nums">
                              <MoneyDisplay amount={row.weightedAvgCost ?? "0.00"} />
                            </TableCell>
                            <TableCell className="text-right font-medium tabular-nums">
                              <MoneyDisplay amount={row.inventoryAssetValue ?? "0.00"} />
                            </TableCell>
                          </>
                        ) : null}
                        <TableCell>
                          {row.isOutOfStock ? (
                            <Badge variant="destructive">{t.inventory.outStockBadge}</Badge>
                          ) : row.isLowStock ? (
                            <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">
                              {t.inventory.lowStockBadge}
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
                              {t.inventory.inStockBadge}
                            </Badge>
                          )}
                        </TableCell>
                        {canAdjust ? (
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setPreselectProduct(row);
                                  setOpeningDialogOpen(true);
                                }}
                              >
                                + Opening
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openAdjustForProduct(row.productId)}
                              >
                                Adjust
                              </Button>
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Tab 2: Immutable Stock Movement Ledger */}
      {activeTab === "movements" ? (
        <Card>
          <CardContent className="space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <select
                value={movementTypeFilter}
                onChange={(e) => {
                  setMovementTypeFilter(e.target.value);
                  void fetchMovements(e.target.value);
                }}
                className="h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground"
              >
                <option value="">{t.inventory.allTypes}</option>
                {MOVEMENT_TYPES.map((mt) => (
                  <option key={mt} value={mt}>
                    {mt}
                  </option>
                ))}
              </select>
              {loading ? <span className="text-xs text-muted-foreground">{t.common.loading}</span> : null}
            </div>

            {movements.length === 0 ? (
              <EmptyState
                icon={ArrowDownUp}
                title={t.common.noData}
                description="Stock movements are automatically logged whenever opening stock, purchases, sales, or adjustments are saved."
              />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.inventory.date}</TableHead>
                      <TableHead>{t.inventory.product}</TableHead>
                      <TableHead>{t.inventory.movementType}</TableHead>
                      <TableHead className="text-right">{t.inventory.qtyDelta}</TableHead>
                      <TableHead className="text-right">{t.inventory.balanceAfter}</TableHead>
                      {canViewCost ? (
                        <TableHead className="text-right">{t.inventory.costDelta}</TableHead>
                      ) : null}
                      <TableHead>{t.inventory.reason}</TableHead>
                      <TableHead>{t.inventory.actor}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {movements.map((m) => {
                      const isPositive = Number(m.quantityDelta) >= 0;
                      return (
                        <TableRow key={m.id}>
                          <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                            {new Date(m.createdAt).toLocaleString("en-IN", {
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </TableCell>
                          <TableCell>
                            <div className="font-medium text-primary">{m.productName}</div>
                            {m.batchNumber ? (
                              <div className="text-xs text-muted-foreground">
                                Batch: {m.batchNumber}
                              </div>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {m.movementType}
                            </Badge>
                          </TableCell>
                          <TableCell
                            className={`text-right font-semibold tabular-nums ${
                              isPositive ? "text-emerald-700" : "text-destructive"
                            }`}
                          >
                            {isPositive ? "+" : ""}
                            {m.quantityDelta} {m.baseUnitSymbol}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {m.balanceAfter} {m.baseUnitSymbol}
                          </TableCell>
                          {canViewCost ? (
                            <TableCell className="text-right tabular-nums">
                              <MoneyDisplay amount={m.totalCost ?? "0.00"} />
                            </TableCell>
                          ) : null}
                          <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                            {m.reason || `${m.referenceType}`}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{m.actorName}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Tab 3: Batches & Expiry */}
      {activeTab === "batches" ? (
        <Card>
          <CardContent className="space-y-4 p-4">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={batchFilter === "all" ? "default" : "outline"}
                onClick={() => {
                  setBatchFilter("all");
                  void fetchBatches("all");
                }}
              >
                All Open Batches
              </Button>
              <Button
                type="button"
                size="sm"
                variant={batchFilter === "expiring" ? "default" : "outline"}
                onClick={() => {
                  setBatchFilter("expiring");
                  void fetchBatches("expiring");
                }}
              >
                {t.inventory.expiringWithin30}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={batchFilter === "expired" ? "destructive" : "outline"}
                onClick={() => {
                  setBatchFilter("expired");
                  void fetchBatches("expired");
                }}
              >
                {t.inventory.expiredOnly}
              </Button>
            </div>

            {batches.length === 0 ? (
              <EmptyState
                icon={AlertTriangle}
                title={t.common.noData}
                description="No matching batches found."
              />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.inventory.product}</TableHead>
                      <TableHead>{t.inventory.batchNumber}</TableHead>
                      <TableHead>{t.inventory.expiryDate}</TableHead>
                      <TableHead>{t.inventory.status}</TableHead>
                      <TableHead className="text-right">{t.inventory.remainingQty}</TableHead>
                      {canViewCost ? (
                        <TableHead className="text-right">{t.inventory.wacCost}</TableHead>
                      ) : null}
                      {canAdjust ? (
                        <TableHead className="text-right">{t.inventory.actions}</TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {batches.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell>
                          <div className="font-medium text-primary">{b.productName}</div>
                          <div className="text-xs text-muted-foreground">{b.productSku}</div>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{b.batchNumber}</TableCell>
                        <TableCell className="tabular-nums text-sm">
                          {b.expiryDate ?? "—"}
                        </TableCell>
                        <TableCell>
                          {b.expiryStatus === "EXPIRED" ? (
                            <Badge variant="destructive">{t.inventory.expiredBadge}</Badge>
                          ) : b.expiryStatus === "EXPIRING_SOON" ? (
                            <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">
                              {t.inventory.expiringSoonBadge} ({b.daysToExpiry}d)
                            </Badge>
                          ) : b.expiryStatus === "OK" ? (
                            <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
                              {t.inventory.okBadge}
                            </Badge>
                          ) : (
                            <Badge variant="outline">{t.inventory.noExpiryBadge}</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          {b.remainingQty} {b.baseUnitSymbol}
                        </TableCell>
                        {canViewCost ? (
                          <TableCell className="text-right tabular-nums">
                            <MoneyDisplay amount={b.unitCost ?? "0.00"} />
                          </TableCell>
                        ) : null}
                        {canAdjust ? (
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                openAdjustForProduct(
                                  b.productId,
                                  b.expiryStatus === "EXPIRED"
                                    ? "EXPIRY_WRITE_OFF"
                                    : "DAMAGE_WRITE_OFF",
                                  b.id,
                                )
                              }
                            >
                              {t.inventory.writeOffExpired}
                            </Button>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Tab 4: Stock Counts */}
      {activeTab === "counts" ? (
        <Card>
          <CardContent className="space-y-4 p-4">
            {counts.length === 0 ? (
              <EmptyState
                icon={ClipboardCheck}
                title={t.common.noData}
                description="Start a physical stock count sheet to reconcile shelf quantities."
              />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.inventory.countNumber}</TableHead>
                      <TableHead>{t.inventory.scope}</TableHead>
                      <TableHead className="text-right">{t.inventory.itemsCount}</TableHead>
                      <TableHead>{t.inventory.status}</TableHead>
                      <TableHead>{t.inventory.actor}</TableHead>
                      <TableHead>{t.inventory.date}</TableHead>
                      <TableHead className="text-right">{t.inventory.actions}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {counts.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-mono font-semibold text-primary">
                          {c.countNumber}
                        </TableCell>
                        <TableCell className="text-sm">
                          {c.scopeType}
                          {c.category ? ` (${c.category.name})` : ""}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{c.itemCount}</TableCell>
                        <TableCell>
                          <Badge
                            className={
                              c.status === "RECONCILED"
                                ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                                : "bg-amber-100 text-amber-800 hover:bg-amber-100"
                            }
                          >
                            {c.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {c.createdByName}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(c.createdAt).toLocaleDateString("en-IN")}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/inventory/counts/${c.id}`}>{t.inventory.openSheet}</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <OpeningStockDialog
        open={openingDialogOpen}
        onOpenChange={setOpeningDialogOpen}
        products={balances}
        preselectedProduct={preselectProduct}
        onSuccess={refreshActive}
      />

      <StockAdjustmentDialog
        open={adjustDialogOpen}
        onOpenChange={setAdjustDialogOpen}
        products={balances}
        preselectedProductId={preselectAdjustProductId}
        preselectedMovementType={preselectAdjustType}
        preselectedBatchId={preselectBatchId}
        onSuccess={refreshActive}
      />

      <NewStockCountDialog
        open={countDialogOpen}
        onOpenChange={setCountDialogOpen}
        categories={categories}
        products={balances}
        onCreated={(id) => router.push(`/inventory/counts/${id}`)}
      />

      <BarcodeScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Scan Barcode for Inventory Action"
        description="Scan an item barcode to add opening stock, adjust stock, or register a new SKU."
        onDetected={(code) => void handleInventoryBarcodeDetected(code)}
      />
    </div>
  );
}
