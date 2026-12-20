"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, Download, FileJson, FileSpreadsheet, ShieldCheck } from "lucide-react";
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
import type { GstFilingReport } from "@/modules/reports/gst-filing.service";

export function GstFilingConsole({ initialReport }: { initialReport: GstFilingReport }) {
  const [report, setReport] = React.useState(initialReport);
  const [fromDate, setFromDate] = React.useState(initialReport.period.fromDate);
  const [toDate, setToDate] = React.useState(initialReport.period.toDate);
  const [loading, setLoading] = React.useState(false);

  const fetchGstPeriod = async (opts: { preset?: string; from?: string; to?: string }) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (opts.preset) qs.set("preset", opts.preset);
      if (opts.from && opts.to) {
        qs.set("from", opts.from);
        qs.set("to", opts.to);
      }
      const res = await fetch(`/api/v1/reports/gst-summary?${qs.toString()}`);
      const json = await res.json();
      if (res.ok && json.ok) {
        const next = json.data as GstFilingReport;
        setReport(next);
        setFromDate(next.period.fromDate);
        setToDate(next.period.toDate);
      }
    } finally {
      setLoading(false);
    }
  };

  const rangeParams = `from=${encodeURIComponent(report.period.fromDate)}&to=${encodeURIComponent(report.period.toDate)}`;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/reports"
            className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-navy"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Reports Center
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-navy">
            <ShieldCheck className="h-6 w-6 text-[#16B8A6]" />
            GST Returns Preparation (GSTR-1 &amp; GSTR-3B)
          </h1>
          <p className="text-sm text-muted-foreground">
            {report.store.name} · Registration:{" "}
            <span className="font-semibold text-navy">{report.store.gstRegistrationType}</span>
            {report.store.gstin ? ` · GSTIN ${report.store.gstin}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <a href={`/api/v1/reports/gst-summary?${rangeParams}&download=gstr1-csv`} download>
              <FileSpreadsheet className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
              HSN CSV
            </a>
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href={`/api/v1/reports/gst-summary?${rangeParams}&download=gstr3b-json`} download>
              <Download className="mr-1.5 h-4 w-4 text-navy" />
              GSTR-3B JSON
            </a>
          </Button>
          <Button asChild size="sm" className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
            <a href={`/api/v1/reports/gst-summary?${rangeParams}&download=gstr1-json`} download>
              <FileJson className="mr-1.5 h-4 w-4" />
              GSTR-1 JSON
            </a>
          </Button>
        </div>
      </div>

      {/* Statutory Verification Notice */}
      <div className="flex items-start gap-2.5 rounded-md border border-amber-300 bg-amber-50/70 px-4 py-3 text-xs text-amber-950">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <span>{report.disclaimer}</span>
      </div>

      {/* Period Filter */}
      <Card className="bg-white">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-wrap gap-1.5">
            {[
              { key: "this_month", label: "This Month" },
              { key: "last_month", label: "Last Month" },
              { key: "fy_ytd", label: "FY YTD" },
            ].map((p) => (
              <Button
                key={p.key}
                type="button"
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={() => void fetchGstPeriod({ preset: p.key })}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void fetchGstPeriod({ from: fromDate, to: toDate });
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-8 w-[calc(50%-1rem)] min-w-[125px] text-xs sm:w-36"
            />
            <span className="text-xs text-muted-foreground">to</span>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-8 w-[calc(50%-1rem)] min-w-[125px] text-xs sm:w-36"
            />
            <Button type="submit" size="sm" className="h-8 bg-[#172B4D] text-white">
              Apply
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* GSTR-3B Summary Strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              3.1(a) Net Outward Output GST
            </p>
            <p className="mt-1 text-2xl font-bold text-navy tabular-nums">
              <MoneyDisplay amount={report.gstr3b.outwardTotalTax} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Taxable: ₹{report.gstr3b.outwardTaxableValue} (CGST ₹{report.gstr3b.outwardCgst} +
              SGST ₹{report.gstr3b.outwardSgst})
            </p>
          </CardContent>
        </Card>
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              4(A)(5) Eligible Input Tax Credit
            </p>
            <p className="mt-1 text-2xl font-bold text-[#16B8A6] tabular-nums">
              <MoneyDisplay amount={report.gstr3b.eligibleItcTotal} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {report.gstr3b.eligibleItcEligible
                ? `Inward Taxable: ₹${report.gstr3b.inwardTaxableValue}`
                : "ITC ₹0.00 (Store GST type is not REGULAR)"}
            </p>
          </CardContent>
        </Card>
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Est. Net Cash GST Payable</p>
            <p className="mt-1 text-2xl font-bold text-navy tabular-nums">
              <MoneyDisplay amount={report.gstr3b.estimatedNetCashGstPayable} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">Output Tax minus Eligible ITC</p>
          </CardContent>
        </Card>
      </div>

      {/* B2CS Tax Rate Summary */}
      <Card className="bg-white">
        <CardHeader className="border-b border-border py-3">
          <CardTitle className="text-base text-navy">GSTR-1 B2CS Summary (Unregistered / Walk-in)</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>GST Rate</TableHead>
                <TableHead className="text-right">Taxable Value</TableHead>
                <TableHead className="text-right">CGST</TableHead>
                <TableHead className="text-right">SGST</TableHead>
                <TableHead className="text-right">Total Tax</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.gstr1.b2cs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-xs text-muted-foreground">
                    No B2CS supplies recorded in this period.
                  </TableCell>
                </TableRow>
              ) : (
                report.gstr1.b2cs.map((r) => (
                  <TableRow key={r.ratePct}>
                    <TableCell>
                      <Badge variant="outline">{r.ratePct}%</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <MoneyDisplay amount={r.taxableValue} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <MoneyDisplay amount={r.cgst} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <MoneyDisplay amount={r.sgst} />
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      <MoneyDisplay amount={r.totalTax} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* HSN Summary */}
      <Card className="bg-white">
        <CardHeader className="border-b border-border py-3">
          <CardTitle className="text-base text-navy">
            GSTR-1 HSN-Wise Summary ({report.gstr1.hsn.length} code/unit groups)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>HSN Code</TableHead>
                <TableHead>UQC</TableHead>
                <TableHead className="text-right">Net Qty</TableHead>
                <TableHead className="text-right">Taxable Value</TableHead>
                <TableHead className="text-right">CGST + SGST</TableHead>
                <TableHead className="text-right">Total Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.gstr1.hsn.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-xs text-muted-foreground">
                    No HSN lines recorded in this period.
                  </TableCell>
                </TableRow>
              ) : (
                report.gstr1.hsn.map((h) => (
                  <TableRow key={`${h.hsnCode}-${h.uqc}`}>
                    <TableCell className="font-mono text-xs font-semibold text-navy">
                      {h.hsnCode}
                    </TableCell>
                    <TableCell className="text-xs">{h.uqc}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{h.netQty}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      <MoneyDisplay amount={h.taxableValue} />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      ₹{(Number(h.cgst) + Number(h.sgst)).toFixed(2)}
                    </TableCell>
                    <TableCell className="text-right text-xs font-semibold tabular-nums">
                      <MoneyDisplay amount={h.totalValue} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
