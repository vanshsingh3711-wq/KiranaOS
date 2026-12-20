"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Calendar, Download, FileSpreadsheet, Printer, Search } from "lucide-react";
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
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";
import type { ReportResult } from "@/modules/reports/reports.queries";

const PRESETS = [
  { key: "today", label: "Today" },
  { key: "this_week", label: "This Week" },
  { key: "this_month", label: "This Month" },
  { key: "last_month", label: "Last Month" },
  { key: "fy_ytd", label: "FY YTD" },
] as const;

function buildQueryParams(opts: {
  preset?: string;
  from?: string;
  to?: string;
  search?: string;
  channel?: string;
  classification?: string;
  page?: number;
}): string {
  const qs = new URLSearchParams();
  if (opts.preset && opts.preset !== "custom") qs.set("preset", opts.preset);
  if (opts.from && opts.to) {
    qs.set("from", opts.from);
    qs.set("to", opts.to);
  }
  if (opts.search?.trim()) qs.set("search", opts.search.trim());
  if (opts.channel) qs.set("channel", opts.channel);
  if (opts.classification) qs.set("classification", opts.classification);
  if (opts.page && opts.page > 1) qs.set("page", String(opts.page));
  return qs.toString();
}

export function ReportViewer({ initialReport }: { initialReport: ReportResult }) {
  const { t } = useLocale();
  const { toast } = useToast();
  const [report, setReport] = React.useState<ReportResult>(initialReport);
  const [preset, setPreset] = React.useState<string>("this_month");
  const [fromDate, setFromDate] = React.useState(initialReport.period.fromDate);
  const [toDate, setToDate] = React.useState(initialReport.period.toDate);
  const [search, setSearch] = React.useState("");
  const [channel, setChannel] = React.useState("");
  const [classification, setClassification] = React.useState("");
  const [loading, setLoading] = React.useState(false);

  const loadReport = React.useCallback(
    async (overrides?: {
      preset?: string;
      from?: string;
      to?: string;
      search?: string;
      channel?: string;
      classification?: string;
      page?: number;
    }) => {
      setLoading(true);
      try {
        const nextPreset = overrides?.preset ?? preset;
        const nextFrom = overrides?.from ?? (nextPreset === "custom" ? fromDate : undefined);
        const nextTo = overrides?.to ?? (nextPreset === "custom" ? toDate : undefined);
        const nextSearch = overrides?.search ?? search;
        const nextChannel = overrides?.channel ?? channel;
        const nextClass = overrides?.classification ?? classification;
        const nextPage = overrides?.page ?? 1;

        const qs = buildQueryParams({
          preset: nextPreset,
          from: nextFrom,
          to: nextTo,
          search: nextSearch,
          channel: nextChannel,
          classification: nextClass,
          page: nextPage,
        });

        const res = await fetch(`/api/v1/reports/${report.reportType}?${qs}`);
        const json = await res.json();
        if (!res.ok || !json.ok) {
          toast({
            title: "Failed to filter report",
            description: json?.error?.message || "Invalid query",
            variant: "destructive",
          });
          return;
        }
        const next = {
          ...json.data,
          meta: json.meta,
        } as ReportResult;
        setReport(next);
        setFromDate(next.period.fromDate);
        setToDate(next.period.toDate);
      } finally {
        setLoading(false);
      }
    },
    [preset, fromDate, toDate, search, channel, classification, report.reportType, toast],
  );

  const exportQuery = buildQueryParams({
    preset,
    from: preset === "custom" ? fromDate : undefined,
    to: preset === "custom" ? toDate : undefined,
    search,
    channel,
    classification,
  });
  const exportUrl = `/api/v1/reports/${report.reportType}/export?${exportQuery}`;
  const xlsxExportUrl = `/api/v1/reports/${report.reportType}/export?${exportQuery ? `${exportQuery}&` : ""}format=xlsx`;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href="/reports"
            className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-navy print:hidden"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t.reports.backToCenter}
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-navy">{report.title}</h1>
          <p className="text-sm text-muted-foreground">{report.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="mr-1.5 h-4 w-4 text-navy" />
            Print
          </Button>
          <a href={xlsxExportUrl} download>
            <Button variant="outline" size="sm" className="border-navy/30 text-navy">
              <FileSpreadsheet className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
              Export Excel (.xlsx)
            </Button>
          </a>
          <a href={exportUrl} download>
            <Button size="sm" className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
              <Download className="mr-1.5 h-4 w-4" />
              {t.reports.exportCsv}
            </Button>
          </a>
        </div>
      </div>

      {/* Filters Card */}
      <Card className="border-border bg-white print:hidden">
        <CardContent className="space-y-3 p-4">
          {report.supportsDateRange ? (
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                <Calendar className="mr-1 h-4 w-4 text-[#16B8A6]" />
                {PRESETS.map((p) => (
                  <Button
                    key={p.key}
                    type="button"
                    size="sm"
                    variant={preset === p.key ? "default" : "outline"}
                    onClick={() => {
                      setPreset(p.key);
                      void loadReport({ preset: p.key, from: undefined, to: undefined, page: 1 });
                    }}
                    className={
                      preset === p.key ? "bg-[#16B8A6] text-white hover:bg-[#13a090]" : "text-navy"
                    }
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPreset("custom");
                  void loadReport({ preset: "custom", from: fromDate, to: toDate, page: 1 });
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <Input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="h-8 w-36 text-xs"
                  required
                />
                <span className="text-xs text-muted-foreground">to</span>
                <Input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="h-8 w-36 text-xs"
                  required
                />
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 bg-[#172B4D] text-white hover:bg-[#10203b]"
                >
                  Apply
                </Button>
              </form>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadReport({ search, page: 1 });
              }}
              className="relative flex flex-1 min-w-52 items-center gap-2"
            >
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter rows by name, SKU, invoice #, or notes..."
                className="h-9 pl-8 text-xs"
              />
              <Button type="submit" size="sm" variant="outline" className="h-9">
                Search
              </Button>
            </form>

            {report.reportType === "expenses" || report.reportType === "cashbook" ? (
              <select
                value={channel}
                onChange={(e) => {
                  const v = e.target.value;
                  setChannel(v);
                  void loadReport({ channel: v, page: 1 });
                }}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
              >
                <option value="">All Payment Channels</option>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="CARD">Card</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
              </select>
            ) : null}

            {report.reportType === "stock-ageing" ? (
              <select
                value={classification}
                onChange={(e) => {
                  const v = e.target.value;
                  setClassification(v);
                  void loadReport({ classification: v, page: 1 });
                }}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
              >
                <option value="">All Velocity Classes</option>
                <option value="FAST_MOVING">Fast Moving</option>
                <option value="SLOW_MOVING">Slow Moving</option>
                <option value="DEAD_STOCK">Dead Stock (60d+)</option>
              </select>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Summary Strip */}
      {report.summary.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {report.summary.map((s) => (
            <Card key={s.label} className="border-border bg-white">
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <p className="mt-1 text-xl font-bold text-navy">
                  {s.format === "money" ? <MoneyDisplay amount={s.value} /> : s.value}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      {/* Data Table */}
      <Card className="border-border bg-white">
        <CardContent className="p-0">
          {report.rows.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No matching rows found"
                description="Try adjusting the date range, payment channel, or search filter."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-[#F4F7FA]">
                    {report.columns.map((col) => (
                      <TableHead
                        key={col.key}
                        className={col.align === "right" ? "text-right" : "text-left"}
                      >
                        {col.label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.rows.map((row, idx) => (
                    <TableRow key={idx}>
                      {report.columns.map((col) => {
                        const raw = row[col.key];
                        const val = raw === null || raw === undefined ? "—" : String(raw);

                        if (col.format === "money") {
                          return (
                            <TableCell key={col.key} className="text-right font-medium text-navy">
                              {val === "No Limit" || val === "—" ? (
                                val
                              ) : (
                                <MoneyDisplay amount={val} />
                              )}
                            </TableCell>
                          );
                        }
                        if (col.format === "date") {
                          return (
                            <TableCell key={col.key} className="text-xs text-muted-foreground">
                              {new Date(val).toLocaleString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </TableCell>
                          );
                        }
                        if (col.format === "badge") {
                          return (
                            <TableCell key={col.key}>
                              <Badge variant="outline" className="text-xs text-navy">
                                {val}
                              </Badge>
                            </TableCell>
                          );
                        }
                        return (
                          <TableCell
                            key={col.key}
                            className={`text-xs ${
                              col.align === "right" ? "text-right font-mono" : "text-navy"
                            }`}
                          >
                            {val}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {/* Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground print:hidden">
            <span>
              Page {report.meta.page} of {report.meta.totalPages} ({report.meta.total} rows)
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={loading || report.meta.page <= 1}
                onClick={() => void loadReport({ page: report.meta.page - 1 })}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={loading || report.meta.page >= report.meta.totalPages}
                onClick={() => void loadReport({ page: report.meta.page + 1 })}
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
