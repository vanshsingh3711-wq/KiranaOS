"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  FilePlus2,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
} from "lucide-react";
import type { SeasonalDemandForecastReport } from "@/modules/inventory/forecasting.queries";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import type {
  RestockSuggestionItem,
  SmartRestockingPlan,
} from "@/modules/inventory/restocking.queries";

export function RestockingConsole({
  initialPlan,
  initialForecast,
  canCreatePo,
}: {
  initialPlan: SmartRestockingPlan;
  initialForecast: SeasonalDemandForecastReport;
  canCreatePo: boolean;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const [plan, setPlan] = React.useState<SmartRestockingPlan>(initialPlan);
  const [forecast, setForecast] = React.useState<SeasonalDemandForecastReport>(initialForecast);
  const [seasonalBoostPct, setSeasonalBoostPct] = React.useState<number>(
    initialForecast.seasonalBoostPct,
  );
  const [loadingForecast, setLoadingForecast] = React.useState(false);
  const [leadDays, setLeadDays] = React.useState<number>(initialPlan.leadDays);

  const refreshForecast = async (nextHorizon: number, nextBoost: number) => {
    setLoadingForecast(true);
    try {
      const res = await fetch(
        `/api/v1/inventory/forecast?horizonDays=${nextHorizon}&seasonalBoostPct=${nextBoost}`,
      );
      const json = await res.json();
      if (res.ok && json.ok) {
        setForecast(json.data as SeasonalDemandForecastReport);
        setSeasonalBoostPct(nextBoost);
      }
    } finally {
      setLoadingForecast(false);
    }
  };
  const [loading, setLoading] = React.useState(false);
  const [creatingSupplierId, setCreatingSupplierId] = React.useState<string | null>(null);

  // Editable per-product PO qty & unit cost overrides
  const [qtyEdits, setQtyEdits] = React.useState<Record<string, string>>({});
  const [priceEdits, setPriceEdits] = React.useState<Record<string, string>>({});
  const [selectedIds, setSelectedIds] = React.useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const grp of initialPlan.supplierGroups) {
      for (const it of grp.items) initial[it.productId] = true;
    }
    return initial;
  });

  const refreshPlan = async (nextLeadDays: number) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/inventory/restocking?leadDays=${nextLeadDays}`);
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Failed to recalculate restocking",
          description: json?.error?.message || "Server error",
          variant: "destructive",
        });
        return;
      }
      const nextPlan = json.data as SmartRestockingPlan;
      setPlan(nextPlan);
      setLeadDays(nextPlan.leadDays);
      const nextSel: Record<string, boolean> = {};
      for (const grp of nextPlan.supplierGroups) {
        for (const it of grp.items) nextSel[it.productId] = true;
      }
      setSelectedIds(nextSel);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateDraftPo = async (supplierId: string, items: RestockSuggestionItem[]) => {
    const picked = items.filter((it) => selectedIds[it.productId] ?? true);
    if (picked.length === 0) {
      toast({
        title: "No SKUs selected",
        description: "Check at least one item before creating a Draft PO.",
        variant: "destructive",
      });
      return;
    }
    setCreatingSupplierId(supplierId);
    try {
      const res = await fetch("/api/v1/inventory/restocking", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          supplierId,
          notes: `Smart Restock Draft PO (${leadDays}-day velocity target)`,
          items: picked.map((it) => ({
            productId: it.productId,
            unitId: it.purchaseUnitId,
            orderedQty: (qtyEdits[it.productId] ?? it.suggestedPurchaseQty).trim(),
            expectedUnitPrice: (priceEdits[it.productId] ?? it.expectedUnitPrice).trim(),
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Failed to create Draft PO",
          description: json?.error?.message || "Check quantities and prices",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: `Draft PO ${json.data.poNumber} created`,
        description: "Review & issue to supplier from Purchase Orders.",
      });
      router.push(`/purchases/orders/${json.data.id}`);
    } finally {
      setCreatingSupplierId(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/inventory"
            className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-navy"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Inventory
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-navy">
            <ShoppingCart className="h-6 w-6 text-[#16B8A6]" />
            Smart Restocking &amp; Expiry Triage
          </h1>
          <p className="text-sm text-muted-foreground">
            30-day sales velocity reorder targets (net of open POs) + FIFO batch expiry risk tracker.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-navy">Cover Target:</span>
          {[7, 14, 21, 30].map((d) => (
            <Button
              key={d}
              type="button"
              size="sm"
              variant={leadDays === d ? "default" : "outline"}
              disabled={loading}
              onClick={() => void refreshPlan(d)}
              className={
                leadDays === d ? "bg-[#16B8A6] text-white hover:bg-[#13a090]" : "text-navy"
              }
            >
              {d}d
            </Button>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void refreshPlan(leadDays)}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">SKUs Needing Reorder</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-navy">
              {plan.summary.reorderSkuCount}
            </p>
          </CardContent>
        </Card>
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Estimated PO Spend</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-navy">
              <MoneyDisplay amount={plan.summary.totalEstimatedPoSpend} />
            </p>
          </CardContent>
        </Card>
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Expired Batches</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-destructive">
              {plan.summary.expiredBatchCount}
            </p>
          </CardContent>
        </Card>
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Expiry Value at Risk ({plan.expiryAlertDays}d)
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-amber-600">
              <MoneyDisplay amount={plan.summary.expiryValueAtRisk} />
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Supplier-Grouped Reorder Suggestions */}
      {plan.supplierGroups.length === 0 && plan.unassignedItems.length === 0 ? (
        <EmptyState
          title="All Stock Levels Healthy"
          description={`No SKUs fall below minimum stock or ${leadDays}-day sales velocity cover.`}
        />
      ) : null}

      {plan.supplierGroups.map((grp) => (
        <Card key={grp.supplierId ?? grp.supplierName} className="border-border bg-white">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-[#F4F7FA]/70 py-3">
            <div>
              <CardTitle className="text-base text-navy">{grp.supplierName}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {grp.items.length} SKU(s) · Est. Order:{" "}
                <MoneyDisplay amount={grp.totalEstimatedCost} />
                {grp.supplierPhone ? ` · ${grp.supplierPhone}` : ""}
              </p>
            </div>
            {canCreatePo && grp.supplierId ? (
              <Button
                type="button"
                size="sm"
                disabled={creatingSupplierId === grp.supplierId}
                onClick={() => void handleCreateDraftPo(grp.supplierId!, grp.items)}
                className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
              >
                <FilePlus2 className="mr-1.5 h-4 w-4" />
                {creatingSupplierId === grp.supplierId ? "Creating PO..." : "Create Draft PO"}
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10"></TableHead>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">On Hand</TableHead>
                    <TableHead className="text-right">30d Sold / Cover</TableHead>
                    <TableHead className="text-right">Order Qty</TableHead>
                    <TableHead className="text-right">Est. Rate (₹)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grp.items.map((it) => (
                    <TableRow key={it.productId}>
                      <TableCell>
                        <input
                          type="checkbox"
                          checked={selectedIds[it.productId] ?? true}
                          onChange={(e) =>
                            setSelectedIds((prev) => ({
                              ...prev,
                              [it.productId]: e.target.checked,
                            }))
                          }
                          aria-label={`Select ${it.name}`}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="font-medium text-navy">{it.name}</div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="font-mono">{it.sku}</span>
                          <Badge
                            variant={it.urgency === "OUT_OF_STOCK" ? "destructive" : "outline"}
                            className="text-[10px]"
                          >
                            {it.urgency}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        <div>
                          {it.onHandBaseQty} {it.baseUnitSymbol}
                        </div>
                        {Number(it.onOrderBaseQty) > 0 ? (
                          <div className="text-[11px] text-[#16B8A6]">
                            +{it.onOrderBaseQty} on PO
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        <div>
                          {it.sold30dBaseQty} {it.baseUnitSymbol}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {it.daysOfCover !== null ? `${it.daysOfCover}d cover` : "Min stock rule"}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Input
                            type="number"
                            step="1"
                            min="1"
                            value={qtyEdits[it.productId] ?? it.suggestedPurchaseQty}
                            onChange={(e) =>
                              setQtyEdits((prev) => ({ ...prev, [it.productId]: e.target.value }))
                            }
                            className="h-8 w-20 text-right text-xs"
                          />
                          <span className="text-xs text-muted-foreground">
                            {it.purchaseUnitSymbol}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={priceEdits[it.productId] ?? it.expectedUnitPrice}
                          onChange={(e) =>
                            setPriceEdits((prev) => ({ ...prev, [it.productId]: e.target.value }))
                          }
                          className="ml-auto h-8 w-24 text-right text-xs"
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ))}

      {plan.unassignedItems.length > 0 ? (
        <Card className="border-amber-200 bg-white">
          <CardHeader className="border-b border-border bg-amber-50/50 py-3">
            <CardTitle className="flex items-center gap-2 text-sm text-amber-900">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              SKUs Without Preferred Supplier ({plan.unassignedItems.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 text-xs text-muted-foreground">
            <p className="mb-2">
              Assign a Preferred Supplier on each product page to enable 1-click Draft PO grouping:
            </p>
            <div className="flex flex-wrap gap-2">
              {plan.unassignedItems.map((it) => (
                <Link
                  key={it.productId}
                  href={`/products/${it.productId}`}
                  className="rounded border border-border bg-[#F4F7FA] px-2.5 py-1 font-medium text-navy hover:border-[#16B8A6]"
                >
                  {it.name} (Need {it.suggestedPurchaseQty} {it.purchaseUnitSymbol})
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Expiring / Expired Batch Triage */}
      <Card className="border-border bg-white">
        <CardHeader className="flex flex-row items-center justify-between border-b border-border py-3">
          <CardTitle className="flex items-center gap-2 text-base text-navy">
            <Clock className="h-4 w-4 text-amber-600" />
            Expiring &amp; Expired Batch Triage ({plan.expiringBatches.length})
          </CardTitle>
          <Button asChild variant="outline" size="sm">
            <Link href="/inventory">Open Stock Write-Off</Link>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {plan.expiringBatches.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">
              No expired batches or batches expiring within {plan.expiryAlertDays} days.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product / Batch</TableHead>
                    <TableHead>Expiry Date</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead className="text-right">Remaining Qty</TableHead>
                    <TableHead className="text-right">WAC Value at Risk</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {plan.expiringBatches.map((b) => (
                    <TableRow key={b.batchId}>
                      <TableCell>
                        <div className="font-medium text-navy">{b.productName}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          Batch: {b.batchNumber}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">{b.expiryDate}</TableCell>
                      <TableCell>
                        <Badge
                          variant={b.severity === "EXPIRED" ? "destructive" : "outline"}
                          className="text-xs"
                        >
                          {b.severity === "EXPIRED"
                            ? `Expired ${Math.abs(b.daysRemaining)}d ago`
                            : `${b.daysRemaining}d left`}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {b.remainingQty} {b.baseUnitSymbol}
                      </TableCell>
                      <TableCell className="text-right font-semibold text-amber-700 tabular-nums">
                        <MoneyDisplay amount={b.estimatedValueAtRisk} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Seasonal & Weekday Demand Forecast */}
      <Card className="border-border bg-white">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border py-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base text-navy">
              <TrendingUp className="h-4 w-4 text-[#16B8A6]" />
              Seasonal &amp; Weekday Demand Forecast ({forecast.horizonDays}d Horizon)
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Computed from {forecast.lookbackDays}-day store weekday sales patterns + festive / salary-week demand boost.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-medium text-navy">Festive / Salary Boost:</span>
            {[0, 15, 30, 50].map((pct) => (
              <Button
                key={pct}
                type="button"
                size="sm"
                variant={seasonalBoostPct === pct ? "default" : "outline"}
                disabled={loadingForecast}
                onClick={() => void refreshForecast(leadDays, pct)}
                className={
                  seasonalBoostPct === pct
                    ? "bg-[#16B8A6] text-white hover:bg-[#13a090]"
                    : "text-navy"
                }
              >
                {pct === 0 ? "Normal (0%)" : `+${pct}%`}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-4 p-4">
          <div className="grid grid-cols-7 gap-2">
            {forecast.weekdaySeasonality.map((w) => (
              <div
                key={w.dayIndex}
                className="rounded border border-border bg-[#F4F7FA] p-2 text-center"
              >
                <div className="text-[11px] font-semibold text-navy">{w.dayLabel}</div>
                <div className="text-sm font-bold text-[#16B8A6]">{w.multiplier}×</div>
                <div className="text-[10px] text-muted-foreground">{w.avgUnitsPerDay}/d</div>
              </div>
            ))}
          </div>

          {forecast.forecasts.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              Record more POS sales history to populate SKU-level seasonal demand projections.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">On Hand</TableHead>
                    <TableHead className="text-right">Avg / Day</TableHead>
                    <TableHead className="text-right">Projected ({forecast.horizonDays}d)</TableHead>
                    <TableHead className="text-right">Stockout Risk</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {forecast.forecasts.slice(0, 15).map((f) => (
                    <TableRow key={f.productId}>
                      <TableCell>
                        <div className="font-medium text-navy">{f.name}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">{f.sku}</div>
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {f.onHandBaseQty} {f.baseUnitSymbol}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {f.avgDailyBaseQty} {f.baseUnitSymbol}
                      </TableCell>
                      <TableCell className="text-right text-xs font-semibold text-navy tabular-nums">
                        {f.projectedHorizonDemand} {f.baseUnitSymbol}
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge
                          variant={
                            f.riskLevel === "CRITICAL"
                              ? "destructive"
                              : f.riskLevel === "WATCH"
                                ? "outline"
                                : "secondary"
                          }
                          className="text-xs"
                        >
                          {f.riskLevel === "HEALTHY"
                            ? f.daysUntilStockout !== null
                              ? `${f.daysUntilStockout}d cover`
                              : "Healthy"
                            : `Short ${f.projectedShortfall} ${f.baseUnitSymbol}`}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
