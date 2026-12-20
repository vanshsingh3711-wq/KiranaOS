"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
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
import { useLocale } from "@/i18n/locale-provider";
import type { PnlPreset } from "@/modules/accounting/pnl.math";
import type { ManagementPnlReport } from "@/modules/accounting/pnl.service";
import type { StoreIntegrityReport } from "@/modules/accounting/reconciliation.service";

const PRESETS: Array<{ key: Exclude<PnlPreset, "custom">; label: string }> = [
  { key: "today", label: "Today" },
  { key: "this_week", label: "This Week" },
  { key: "this_month", label: "This Month" },
  { key: "last_month", label: "Last Month" },
  { key: "fy_ytd", label: "FY YTD" },
];

function DeltaBadge({
  deltaAmount,
  deltaPct,
  invertGood,
}: {
  deltaAmount: string;
  deltaPct: string | null;
  invertGood?: boolean;
}) {
  const num = Number(deltaAmount);
  if (num === 0) {
    return <span className="text-[11px] text-slate-400">No change vs prior period</span>;
  }
  const positive = num > 0;
  const good = invertGood ? !positive : positive;
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium ${
        good ? "text-emerald-600" : "text-rose-600"
      }`}
    >
      {positive ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
      {positive ? "+" : ""}
      <MoneyDisplay amount={deltaAmount} />
      {deltaPct !== null ? ` (${positive ? "+" : ""}${deltaPct}%)` : ""}
    </span>
  );
}

export function PnlConsole({ initialReport }: { initialReport: ManagementPnlReport }) {
  const { t } = useLocale();
  const { toast } = useToast();
  const [report, setReport] = React.useState<ManagementPnlReport>(initialReport);
  const [fromDate, setFromDate] = React.useState(initialReport.period.fromDate);
  const [toDate, setToDate] = React.useState(initialReport.period.toDate);
  const [loading, setLoading] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);

  const fetchPnl = React.useCallback(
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
        const res = await fetch(`/api/v1/reports/pnl?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok || !json.ok) {
          toast({
            title: "Failed to load P&L report",
            description: json?.error?.message || "Invalid date range",
            variant: "destructive",
          });
          return;
        }
        const nextReport = json.data as ManagementPnlReport;
        setReport(nextReport);
        setFromDate(nextReport.period.fromDate);
        setToDate(nextReport.period.toDate);
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  const handleReverify = async () => {
    setVerifying(true);
    try {
      const res = await fetch("/api/v1/finance/reconciliation");
      const json = await res.json();
      if (res.ok && json.ok) {
        const integrity = json.data as StoreIntegrityReport;
        setReport((prev) => ({ ...prev, reconciliation: integrity }));
        toast({
          title: integrity.ok
            ? "All 7 Financial Invariants Verified"
            : "Financial Discrepancy Detected",
          description: `${integrity.passedCount}/${integrity.totalChecks} checks passed.`,
          variant: integrity.ok ? "default" : "destructive",
        });
      }
    } finally {
      setVerifying(false);
    }
  };

  const { current, previous, comparison, periodCashFlow, excludedOwnerMovements, reconciliation } =
    report;
  const ctrl = reconciliation.controlBalances;
  const netProfitPositive = Number(current.netOperatingProfit) >= 0;

  return (
    <div className="space-y-5">
      {/* Page Header & Date Controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <Link
            href="/reports"
            className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-navy print:hidden"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t.reports.backToCenter}
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-navy">{t.reports.pnlTitle}</h1>
          <p className="text-sm text-muted-foreground">{t.reports.pnlSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="mr-1.5 h-4 w-4 text-navy" />
            Print P&amp;L
          </Button>
          <a
            href={`/api/v1/reports/pnl/pdf?from=${encodeURIComponent(report.period.fromDate)}&to=${encodeURIComponent(report.period.toDate)}`}
            download
          >
            <Button variant="outline" size="sm" className="border-navy/30 text-navy">
              <FileText className="mr-1.5 h-4 w-4 text-[#172B4D]" />
              Download PDF
            </Button>
          </a>
          <a
            href={`/api/v1/reports/pnl/export?from=${encodeURIComponent(report.period.fromDate)}&to=${encodeURIComponent(report.period.toDate)}&format=xlsx`}
            download
          >
            <Button variant="outline" size="sm" className="border-navy/30 text-navy">
              <FileSpreadsheet className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
              Export Excel (.xlsx)
            </Button>
          </a>
          <a
            href={`/api/v1/reports/pnl/export?from=${encodeURIComponent(report.period.fromDate)}&to=${encodeURIComponent(report.period.toDate)}`}
            download
          >
            <Button size="sm" className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
              <Download className="mr-1.5 h-4 w-4" />
              {t.reports.exportCsv}
            </Button>
          </a>
        </div>
      </div>

      {/* Date Presets & Custom Range */}
      <Card className="border-border bg-white print:hidden">
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="mr-1 h-4 w-4 text-[#16B8A6]" />
            {PRESETS.map((p) => (
              <Button
                key={p.key}
                type="button"
                size="sm"
                variant={report.preset === p.key ? "default" : "outline"}
                onClick={() => void fetchPnl({ preset: p.key })}
                disabled={loading}
                className={
                  report.preset === p.key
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
              void fetchPnl({ from: fromDate, to: toDate });
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="From Date"
              className="h-9 w-36 text-xs"
              required
            />
            <span className="text-xs text-muted-foreground">to</span>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="To Date"
              className="h-9 w-36 text-xs"
              required
            />
            <Button
              type="submit"
              size="sm"
              disabled={loading}
              className="bg-[#172B4D] text-white hover:bg-[#10203b]"
            >
              {loading ? "Loading..." : "Apply"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Honest Scope Disclaimer */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs text-navy">
        <span>{t.reports.disclaimer}</span>
        <span className="font-medium text-muted-foreground">
          Period: {report.period.fromDate} to {report.period.toDate} (vs{" "}
          {report.period.previousFromDate} to {report.period.previousToDate})
        </span>
      </div>

      {/* 4 Headline KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">{t.reports.netRevenue}</p>
            <p className="mt-1 text-2xl font-bold text-navy">
              <MoneyDisplay amount={current.netRevenue} />
            </p>
            <div className="mt-1">
              <DeltaBadge
                deltaAmount={comparison.netRevenue.deltaAmount}
                deltaPct={comparison.netRevenue.deltaPct}
              />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-white">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-muted-foreground">{t.reports.grossProfit}</p>
              <Badge variant="outline" className="border-teal-200 bg-teal-50 text-[#0d9488]">
                {current.grossMarginPct}% margin
              </Badge>
            </div>
            <p className="mt-1 text-2xl font-bold text-navy">
              <MoneyDisplay amount={current.grossProfit} />
            </p>
            <div className="mt-1">
              <DeltaBadge
                deltaAmount={comparison.grossProfit.deltaAmount}
                deltaPct={comparison.grossProfit.deltaPct}
              />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              {t.reports.operatingCosts}
            </p>
            <p className="mt-1 text-2xl font-bold text-navy">
              <MoneyDisplay amount={current.totalOperatingCosts} />
            </p>
            <div className="mt-1">
              <DeltaBadge
                deltaAmount={comparison.totalOperatingCosts.deltaAmount}
                deltaPct={comparison.totalOperatingCosts.deltaPct}
                invertGood
              />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-[#172B4D] text-white">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-300">{t.reports.netProfit}</p>
              <Badge
                className={
                  netProfitPositive
                    ? "bg-[#16B8A6] text-white hover:bg-[#16B8A6]"
                    : "bg-rose-500 text-white hover:bg-rose-500"
                }
              >
                {current.netMarginPct}% net
              </Badge>
            </div>
            <p className="mt-1 text-2xl font-bold text-white">
              <MoneyDisplay amount={current.netOperatingProfit} />
            </p>
            <p className="mt-1 text-[11px] text-slate-300">
              Prior period: <MoneyDisplay amount={previous.netOperatingProfit} />
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Split: Income Statement vs Cash & Balance Position */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* Income Statement (2/3 width) */}
        <Card className="border-border bg-white lg:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="text-base text-navy">
              Income Statement ({report.period.fromDate} – {report.period.toDate})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="bg-[#F4F7FA]">
                  <TableHead>Line Item (GL Account)</TableHead>
                  <TableHead className="text-right">Current Period</TableHead>
                  <TableHead className="text-right">Prior Period</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="font-medium text-navy">
                    Gross Sales Revenue (Excl. GST) <span className="text-xs text-muted-foreground">[4000]</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <MoneyDisplay amount={current.grossSalesRevenue} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    <MoneyDisplay amount={previous.grossSalesRevenue} />
                  </TableCell>
                </TableRow>

                <TableRow>
                  <TableCell className="pl-6 text-rose-700">
                    Less: Sales Returns &amp; Allowances <span className="text-xs text-muted-foreground">[4100]</span>
                  </TableCell>
                  <TableCell className="text-right text-rose-700">
                    (<MoneyDisplay amount={current.salesReturns} />)
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    (<MoneyDisplay amount={previous.salesReturns} />)
                  </TableCell>
                </TableRow>

                <TableRow className="bg-[#F4F7FA]/70 font-semibold">
                  <TableCell className="text-navy">Net Revenue</TableCell>
                  <TableCell className="text-right text-navy">
                    <MoneyDisplay amount={current.netRevenue} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    <MoneyDisplay amount={previous.netRevenue} />
                  </TableCell>
                </TableRow>

                <TableRow>
                  <TableCell className="pl-6 text-navy">
                    Less: Cost of Goods Sold (Moving WAC) <span className="text-xs text-muted-foreground">[5000]</span>
                  </TableCell>
                  <TableCell className="text-right">
                    (<MoneyDisplay amount={current.cogs} />)
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    (<MoneyDisplay amount={previous.cogs} />)
                  </TableCell>
                </TableRow>

                <TableRow className="bg-teal-50/50 font-semibold">
                  <TableCell className="text-navy">
                    Gross Profit ({current.grossMarginPct}%)
                  </TableCell>
                  <TableCell className="text-right text-[#0d9488]">
                    <MoneyDisplay amount={current.grossProfit} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    <MoneyDisplay amount={previous.grossProfit} />
                  </TableCell>
                </TableRow>

                <TableRow>
                  <TableCell className="font-medium text-navy">
                    Store Operating Expenses <span className="text-xs text-muted-foreground">[6300]</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <MoneyDisplay amount={current.operatingExpenses} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    <MoneyDisplay amount={previous.operatingExpenses} />
                  </TableCell>
                </TableRow>

                {current.expenseBreakdown.map((cat) => (
                  <TableRow key={cat.categoryName} className="text-xs">
                    <TableCell className="pl-8 text-muted-foreground">• {cat.categoryName}</TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      <MoneyDisplay amount={cat.amount} />
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">—</TableCell>
                  </TableRow>
                ))}

                <TableRow>
                  <TableCell className="text-navy">
                    Inventory Shrinkage &amp; Wastage <span className="text-xs text-muted-foreground">[6100]</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <MoneyDisplay amount={current.inventoryShrinkage} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    <MoneyDisplay amount={previous.inventoryShrinkage} />
                  </TableCell>
                </TableRow>

                <TableRow>
                  <TableCell className="text-navy">
                    Cash Register Over / Short Variance <span className="text-xs text-muted-foreground">[6200]</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <MoneyDisplay amount={current.cashOverShort} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    <MoneyDisplay amount={previous.cashOverShort} />
                  </TableCell>
                </TableRow>

                <TableRow>
                  <TableCell className="text-navy">
                    Invoice Rounding Adjustment <span className="text-xs text-muted-foreground">[6400]</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <MoneyDisplay amount={current.roundingAdjustment} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    <MoneyDisplay amount={previous.roundingAdjustment} />
                  </TableCell>
                </TableRow>

                <TableRow className="bg-[#172B4D] font-bold text-white hover:bg-[#172B4D]">
                  <TableCell className="text-white">
                    Net Operating Profit ({current.netMarginPct}%)
                  </TableCell>
                  <TableCell className="text-right text-white">
                    <MoneyDisplay amount={current.netOperatingProfit} />
                  </TableCell>
                  <TableCell className="text-right text-slate-300">
                    <MoneyDisplay amount={previous.netOperatingProfit} />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Right Column: Cash Flow vs Profit & Balance Snapshot */}
        <div className="space-y-4">
          {report.channelSales ? (
            <Card className="border-border bg-white">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold text-navy">
                  Sales by Channel (Counter POS vs Online Store)
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex items-center justify-between rounded-md bg-[#F4F7FA] px-3 py-2">
                  <div>
                    <div className="font-semibold text-navy">Counter POS</div>
                    <div className="text-muted-foreground">
                      {report.channelSales.counterPos.count} invoice(s) · Net ₹
                      {report.channelSales.counterPos.taxableRevenue}
                    </div>
                  </div>
                  <div className="font-bold text-navy">
                    <MoneyDisplay amount={report.channelSales.counterPos.grandTotal} />
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-md bg-[#16B8A6]/10 px-3 py-2">
                  <div>
                    <div className="font-semibold text-navy">Online Store</div>
                    <div className="text-muted-foreground">
                      {report.channelSales.onlineOrders.count} order(s) · Net ₹
                      {report.channelSales.onlineOrders.taxableRevenue}
                    </div>
                  </div>
                  <div className="font-bold text-[#0e7c70]">
                    <MoneyDisplay amount={report.channelSales.onlineOrders.grandTotal} />
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card className="border-border bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold text-navy">
                {t.reports.cashVsProfitTitle}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="rounded-lg bg-[#F4F7FA] p-3 space-y-1.5">
                <p className="font-semibold text-navy">Period Collections &amp; Outflows</p>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Cash In / Out</span>
                  <span className="font-medium text-navy">
                    +<MoneyDisplay amount={periodCashFlow.cashIn} /> / −
                    <MoneyDisplay amount={periodCashFlow.cashOut} />
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">UPI In / Out</span>
                  <span className="font-medium text-navy">
                    +<MoneyDisplay amount={periodCashFlow.upiIn} /> / −
                    <MoneyDisplay amount={periodCashFlow.upiOut} />
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Card + Bank In</span>
                  <span className="font-medium text-navy">
                    +<MoneyDisplay amount={periodCashFlow.cardIn} /> / +
                    <MoneyDisplay amount={periodCashFlow.bankIn} />
                  </span>
                </div>
                <div className="flex justify-between border-t border-border pt-1.5 font-semibold text-navy">
                  <span>Net Cash &amp; Bank Flow</span>
                  <MoneyDisplay amount={periodCashFlow.netCashAndBankFlow} />
                </div>
              </div>

              <div className="rounded-lg border border-border p-3 space-y-1.5">
                <p className="font-semibold text-navy">Current Balance Position</p>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Cash-in-Hand [1000]</span>
                  <MoneyDisplay amount={ctrl.cashInHand1000} />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Bank &amp; UPI [1010]</span>
                  <MoneyDisplay amount={ctrl.bankUpi1010} />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Inventory Valuation [1300]</span>
                  <MoneyDisplay amount={ctrl.inventoryAsset1300} />
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>Customer Udhaar [1200]</span>
                  <MoneyDisplay amount={ctrl.customerReceivables1200} />
                </div>
                <div className="flex justify-between text-rose-700">
                  <span>Supplier Payables [2000]</span>
                  <MoneyDisplay amount={ctrl.supplierPayables2000} />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">GST Output [2100] / Input [1400]</span>
                  <span>
                    <MoneyDisplay amount={ctrl.gstOutputPayable2100} /> /{" "}
                    <MoneyDisplay amount={ctrl.gstInputCredit1400} />
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3 space-y-1.5">
                <p className="font-semibold text-navy">{t.reports.ownerExcludedTitle}</p>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Owner Capital Introduced [3000]</span>
                  <MoneyDisplay amount={excludedOwnerMovements.ownerCapitalIntroduced} />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Owner Drawings Taken [3100]</span>
                  <MoneyDisplay amount={excludedOwnerMovements.ownerDrawings} />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 7-Point Financial Integrity Suite */}
      <Card className="border-border bg-white">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck
              className={`h-5 w-5 ${reconciliation.ok ? "text-[#16B8A6]" : "text-rose-600"}`}
            />
            <div>
              <CardTitle className="text-base text-navy">{t.reports.integrityTitle}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {reconciliation.passedCount}/{reconciliation.totalChecks} automated ledger &amp;
                sub-ledger invariants verified
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleReverify}
            disabled={verifying}
            className="print:hidden"
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${verifying ? "animate-spin" : ""}`} />
            {verifying ? "Verifying..." : t.reports.reverify}
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="bg-[#F4F7FA]">
                <TableHead>Invariant Check</TableHead>
                <TableHead className="text-right">Expected (GL / Rule)</TableHead>
                <TableHead className="text-right">Actual (Sub-Ledger)</TableHead>
                <TableHead className="text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reconciliation.checks.map((chk) => (
                <TableRow key={chk.key}>
                  <TableCell className="text-xs font-medium text-navy">
                    <div>{chk.label}</div>
                    {chk.details ? (
                      <div className="mt-0.5 text-[11px] text-rose-600">{chk.details}</div>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs text-muted-foreground">
                    {chk.expectedValue}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs font-medium text-navy">
                    {chk.actualValue}
                  </TableCell>
                  <TableCell className="text-right">
                    {chk.passed ? (
                      <Badge className="bg-emerald-50 text-emerald-700 hover:bg-emerald-50">
                        <CheckCircle2 className="mr-1 h-3 w-3" />
                        PASS
                      </Badge>
                    ) : (
                      <Badge variant="destructive">
                        <AlertCircle className="mr-1 h-3 w-3" />
                        MISMATCH
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
