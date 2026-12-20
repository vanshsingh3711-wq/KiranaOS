"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Calendar,
  Clock,
  IndianRupee,
  Package,
  ShoppingCart,
  Smartphone,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Zap,
} from "lucide-react";
import {
  BreakdownDonutChart,
  SalesProfitTrendChart,
} from "@/components/dashboard/dashboard-charts";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import type { PnlPreset } from "@/modules/accounting/pnl.math";
import type { DashboardData } from "@/modules/dashboard/dashboard.queries";

const DATE_PRESETS: Array<{ key: Exclude<PnlPreset, "custom">; label: string }> = [
  { key: "today", label: "Today" },
  { key: "this_week", label: "This Week" },
  { key: "this_month", label: "This Month" },
  { key: "last_month", label: "Last Month" },
  { key: "fy_ytd", label: "FY YTD" },
];

export function DashboardConsole({ initialData }: { initialData: DashboardData }) {
  const { toast } = useToast();
  const [data, setData] = React.useState<DashboardData>(initialData);
  const [fromDate, setFromDate] = React.useState(initialData.period.fromDate);
  const [toDate, setToDate] = React.useState(initialData.period.toDate);
  const [loading, setLoading] = React.useState(false);

  const loadDashboard = React.useCallback(
    async (params: { preset?: string; from?: string; to?: string }) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (params.preset && params.preset !== "custom") {
          qs.set("preset", params.preset);
        }
        if (params.from && params.to) {
          qs.set("from", params.from);
          qs.set("to", params.to);
        }
        const res = await fetch(`/api/v1/dashboard?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok || !json.ok) {
          toast({
            title: "Could not refresh dashboard",
            description: json?.error?.message || "Invalid date filter",
            variant: "destructive",
          });
          return;
        }
        const next = json.data as DashboardData;
        setData(next);
        setFromDate(next.period.fromDate);
        setToDate(next.period.toDate);
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  const totalAlerts =
    data.alerts.lowStockItems.length +
    data.alerts.expiringBatches.length +
    data.alerts.overdueCustomers.length;

  return (
    <div className="space-y-5">
      {/* Top Control Strip */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy">{data.storeName} Overview</h1>
          <p className="text-sm text-muted-foreground">
            Live business snapshot ({data.period.fromDate} to {data.period.toDate})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/cashbook"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
              data.registerStatus.isOpen
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
            }`}
          >
            <Wallet className="h-3.5 w-3.5" />
            {data.registerStatus.isOpen && data.registerStatus.expectedClosingCash !== null ? (
              <>
                Register Open: <MoneyDisplay amount={data.registerStatus.expectedClosingCash} />
              </>
            ) : (
              "Day Closed — Open Register"
            )}
          </Link>

          <Link href="/quick-entry">
            <Button
              size="sm"
              variant="outline"
              className="border-[#16B8A6]/50 text-[#172B4D] hover:bg-[#16B8A6]/10"
            >
              <Zap className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
              Quick Sell
            </Button>
          </Link>

          <Link href="/pos">
            <Button size="sm" className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
              <ShoppingCart className="mr-1.5 h-4 w-4" />
              Make Bill
            </Button>
          </Link>
        </div>
      </div>

      {/* Date Filters */}
      <Card className="border-border bg-white">
        <CardContent className="flex flex-col gap-3 p-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="mr-1 h-4 w-4 text-[#16B8A6]" />
            {DATE_PRESETS.map((p) => (
              <Button
                key={p.key}
                type="button"
                size="sm"
                variant={data.period.preset === p.key ? "default" : "outline"}
                onClick={() => void loadDashboard({ preset: p.key })}
                disabled={loading}
                className={
                  data.period.preset === p.key
                    ? "bg-[#16B8A6] text-white hover:bg-[#13a090]"
                    : "text-navy"
                }
              >
                {p.label}
              </Button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadDashboard({ from: fromDate, to: toDate });
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="Dashboard From Date"
              className="h-8 w-36 text-xs"
              required
            />
            <span className="text-xs text-muted-foreground">to</span>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="Dashboard To Date"
              className="h-8 w-36 text-xs"
              required
            />
            <Button
              type="submit"
              size="sm"
              disabled={loading}
              className="h-8 bg-[#172B4D] text-white hover:bg-[#10203b]"
            >
              {loading ? "..." : "Apply"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Row 1: Profitability Cards (Accrual Basis — Hidden from Cashiers without finance:view_pnl) */}
      {data.visibility.canViewPnl && data.profitability ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="border-border bg-white">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Net Sales (Excl. GST)</span>
                <IndianRupee className="h-4 w-4 text-[#172B4D]" />
              </div>
              <p className="mt-1 text-2xl font-bold text-navy">
                <MoneyDisplay amount={data.profitability.netRevenue} />
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {data.salesActivity.completedBillsCount} bill(s) • Returns:{" "}
                <MoneyDisplay amount={data.profitability.salesReturns} />
              </p>
            </CardContent>
          </Card>

          <Card className="border-border bg-white">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Gross Profit</span>
                <Badge variant="outline" className="border-teal-200 bg-teal-50 text-[#0d9488]">
                  {data.profitability.grossMarginPct}%
                </Badge>
              </div>
              <p className="mt-1 text-2xl font-bold text-[#0d9488]">
                <MoneyDisplay amount={data.profitability.grossProfit} />
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                COGS: <MoneyDisplay amount={data.profitability.cogs} />
              </p>
            </CardContent>
          </Card>

          <Card className="border-border bg-white">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Operating Expenses</span>
                <Wallet className="h-4 w-4 text-rose-600" />
              </div>
              <p className="mt-1 text-2xl font-bold text-navy">
                <MoneyDisplay amount={data.profitability.operatingExpenses} />
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Excludes owner drawings &amp; stock purchases
              </p>
            </CardContent>
          </Card>

          <Card className="border-border bg-[#172B4D] text-white">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>Est. Net Operating Profit</span>
                <Badge className="bg-[#16B8A6] text-white hover:bg-[#16B8A6]">
                  {data.profitability.netMarginPct}%
                </Badge>
              </div>
              <p className="mt-1 text-2xl font-bold text-white">
                <MoneyDisplay amount={data.profitability.netOperatingProfit} />
              </p>
              <p className="mt-1 text-[11px] text-slate-300">
                Shrinkage: <MoneyDisplay amount={data.profitability.inventoryShrinkage} /> • Over/Short:{" "}
                <MoneyDisplay amount={data.profitability.cashOverShort} />
              </p>
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card className="border-border bg-[#172B4D] text-white">
            <CardContent className="p-4">
              <p className="text-xs text-slate-300">Counter Billed Sales (Incl. GST)</p>
              <p className="mt-1 text-2xl font-bold">
                <MoneyDisplay amount={data.salesActivity.grossBilledTotal} />
              </p>
              <p className="mt-1 text-xs text-teal-300">
                {data.salesActivity.completedBillsCount} completed bill(s)
              </p>
            </CardContent>
          </Card>
          <Card className="border-border bg-white">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Held Bills Pending</p>
              <p className="mt-1 text-2xl font-bold text-navy">{data.registerStatus.heldBillsCount}</p>
              <Link href="/sales" className="mt-1 inline-flex items-center text-xs font-semibold text-[#0d9488] hover:underline">
                View Open / Held Bills <ArrowRight className="ml-1 h-3 w-3" />
              </Link>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Row 2: Cash Collected vs Balance Sheet Positions */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border bg-white">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Cash Collected</span>
              <Banknote className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1 text-xl font-bold text-navy">
              <MoneyDisplay amount={data.collections.cashCollected} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">Physical drawer inflows</p>
          </CardContent>
        </Card>

        <Card className="border-border bg-white">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>UPI &amp; Digital Collected</span>
              <Smartphone className="h-4 w-4 text-[#16B8A6]" />
            </div>
            <p className="mt-1 text-xl font-bold text-navy">
              <MoneyDisplay amount={data.collections.totalDigitalCollected} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              UPI: <MoneyDisplay amount={data.collections.upiCollected} /> • Card:{" "}
              <MoneyDisplay amount={data.collections.cardCollected} />
            </p>
          </CardContent>
        </Card>

        {data.visibility.canViewCustomers && data.positions.customerReceivables !== null ? (
          <Card className="border-border bg-white">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Customer Udhaar Dues</span>
                <Users className="h-4 w-4 text-navy" />
              </div>
              <p className="mt-1 text-xl font-bold text-navy">
                <MoneyDisplay amount={data.positions.customerReceivables} />
              </p>
              <p className="mt-1 text-[11px]">
                {data.positions.overdueCustomersCount > 0 ? (
                  <span className="font-semibold text-rose-600">
                    {data.positions.overdueCustomersCount} overdue account(s)
                  </span>
                ) : (
                  <span className="text-emerald-700">No overdue accounts</span>
                )}
              </p>
            </CardContent>
          </Card>
        ) : null}

        {data.visibility.canViewCost && data.positions.inventoryValuation !== null ? (
          <Card className="border-border bg-white">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Inventory Asset Valuation</span>
                <Package className="h-4 w-4 text-navy" />
              </div>
              <p className="mt-1 text-xl font-bold text-navy">
                <MoneyDisplay amount={data.positions.inventoryValuation} />
              </p>
              {data.visibility.canViewSuppliers && data.positions.supplierPayables !== null ? (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Supplier Dues: <MoneyDisplay amount={data.positions.supplierPayables} />
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-muted-foreground">At Moving WAC cost</p>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>

      {/* Row 3: Action Alerts & Recent Transactions */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="border-border bg-white">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-base text-navy">
              <AlertTriangle
                className={`h-4 w-4 ${totalAlerts > 0 ? "text-amber-600" : "text-emerald-600"}`}
              />
              Needs Attention ({totalAlerts})
            </CardTitle>
            <Link href="/reports/expiry-low-stock" className="text-xs font-semibold text-[#0d9488] hover:underline">
              Full Alert Report →
            </Link>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {totalAlerts === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-[#F4F7FA] p-6 text-center text-muted-foreground">
                All stock levels, expiry dates, and customer dues are healthy.
              </div>
            ) : null}

            {data.alerts.lowStockItems.length > 0 ? (
              <div className="space-y-1.5">
                <p className="font-semibold text-navy">Low / Out-of-Stock Items</p>
                {data.alerts.lowStockItems.slice(0, 4).map((item) => (
                  <div
                    key={item.productId}
                    className="flex items-center justify-between rounded-md border border-amber-200 bg-amber-50/60 px-3 py-1.5"
                  >
                    <div>
                      <span className="font-medium text-navy">{item.name}</span>{" "}
                      <span className="text-muted-foreground">({item.sku})</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold text-amber-900">
                        {Number(item.onHandQty)} / {Number(item.minStockLevel)} {item.unitSymbol}
                      </span>
                      <Link href="/purchases/new" className="font-semibold text-[#0d9488] hover:underline">
                        Restock
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {data.alerts.expiringBatches.length > 0 ? (
              <div className="space-y-1.5">
                <p className="font-semibold text-navy">Expired / Expiring Soon (≤ 30 days)</p>
                {data.alerts.expiringBatches.slice(0, 4).map((b) => (
                  <div
                    key={b.batchId}
                    className="flex items-center justify-between rounded-md border border-rose-200 bg-rose-50/60 px-3 py-1.5"
                  >
                    <div>
                      <span className="font-medium text-navy">{b.productName}</span>{" "}
                      <span className="text-muted-foreground">[{b.batchNumber}]</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge variant="outline" className="border-rose-300 bg-white text-rose-700">
                        {b.daysToExpiry < 0
                          ? `Expired ${Math.abs(b.daysToExpiry)}d ago`
                          : b.daysToExpiry === 0
                            ? "Expires Today"
                            : `${b.daysToExpiry}d left`}
                      </Badge>
                      <Link href="/inventory" className="font-semibold text-navy hover:underline">
                        Review
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {data.alerts.overdueCustomers.length > 0 ? (
              <div className="space-y-1.5">
                <p className="font-semibold text-navy">Overdue Customer Udhaar</p>
                {data.alerts.overdueCustomers.slice(0, 3).map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between rounded-md border border-border bg-[#F4F7FA] px-3 py-1.5"
                  >
                    <span className="font-medium text-navy">{c.name}</span>
                    <div className="flex items-center gap-3">
                      <span className="font-semibold text-rose-700">
                        <MoneyDisplay amount={c.overdueAmount} /> overdue
                      </span>
                      <Link href={`/customers/${c.id}`} className="font-semibold text-[#0d9488] hover:underline">
                        Collect
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className="border-border bg-white">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-base text-navy">
              <Clock className="h-4 w-4 text-[#16B8A6]" />
              Recent Transactions
            </CardTitle>
            <Link href="/sales" className="text-xs font-semibold text-[#0d9488] hover:underline">
              Sales History →
            </Link>
          </CardHeader>
          <CardContent>
            {data.recentTransactions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-[#F4F7FA] p-6 text-center text-xs text-muted-foreground">
                No transactions recorded yet. Create a POS bill or purchase receipt to begin.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {data.recentTransactions.map((tx) => (
                  <Link
                    key={`${tx.kind}-${tx.id}`}
                    href={tx.href}
                    className="flex items-center justify-between py-2.5 text-xs hover:bg-[#F4F7FA]/60"
                  >
                    <div className="min-w-0 pr-3">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-[10px] font-semibold text-navy">
                          {tx.kind}
                        </Badge>
                        <span className="font-mono font-semibold text-navy">{tx.reference}</span>
                      </div>
                      <p className="mt-0.5 truncate text-muted-foreground">{tx.partyName}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold text-navy">
                        <MoneyDisplay amount={tx.amount} />
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {new Date(tx.timestamp).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Row 4: Recharts Trends & Breakdowns */}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="border-border bg-white lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-base text-navy">
              <TrendingUp className="h-4 w-4 text-[#16B8A6]" />
              {data.visibility.canViewPnl
                ? `Sales & Gross Profit Trend (${data.period.trendFromDate} to ${data.period.trendToDate})`
                : `Daily Sales Trend (${data.period.trendFromDate} to ${data.period.trendToDate})`}
            </CardTitle>
            {data.visibility.canViewPnl ? (
              <Link href="/reports/pnl" className="text-xs font-semibold text-[#0d9488] hover:underline">
                Full P&amp;L →
              </Link>
            ) : null}
          </CardHeader>
          <CardContent>
            <SalesProfitTrendChart
              data={data.trends.dailySeries}
              showProfit={data.visibility.canViewPnl}
            />
          </CardContent>
        </Card>

        <Card className="border-border bg-white">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-base text-navy">
              {data.visibility.canViewPnl ? (
                <>
                  <Truck className="h-4 w-4 text-[#172B4D]" />
                  Expense Breakdown
                </>
              ) : (
                <>
                  <Banknote className="h-4 w-4 text-[#172B4D]" />
                  Collection Mix
                </>
              )}
            </CardTitle>
            {data.visibility.canViewPnl ? (
              <Link href="/reports" className="text-xs font-semibold text-[#0d9488] hover:underline">
                All Reports →
              </Link>
            ) : null}
          </CardHeader>
          <CardContent>
            {data.visibility.canViewPnl ? (
              <BreakdownDonutChart
                data={data.trends.expenseBreakdown}
                emptyMessage="No posted operating expenses in this period."
              />
            ) : (
              <BreakdownDonutChart
                data={data.trends.paymentMix.map((m) => ({ name: m.channel, amount: m.amount }))}
                emptyMessage="No collections recorded in this period."
              />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
