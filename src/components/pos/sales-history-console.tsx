"use client";

import * as React from "react";
import Link from "next/link";
import { Plus, Receipt, Search } from "lucide-react";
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

interface SaleRow {
  id: string;
  invoiceNumber: string | null;
  status: string;
  saleDate: string;
  customer: { id: string; name: string; phone: string | null } | null;
  cashierName: string;
  grandTotal: string;
  paidAmount: string;
  creditAmount: string;
  itemCount: number;
}

export function SalesHistoryConsole({ initialSales }: { initialSales: SaleRow[] }) {
  const { t } = useLocale();
  const [sales, setSales] = React.useState(initialSales);
  const [statusFilter, setStatusFilter] = React.useState("");
  const [search, setSearch] = React.useState("");

  const reload = async (nextSearch = search, nextStatus = statusFilter) => {
    const params = new URLSearchParams({ pageSize: "50" });
    if (nextSearch.trim()) params.set("search", nextSearch.trim());
    if (nextStatus) params.set("status", nextStatus);
    const res = await fetch(`/api/v1/sales?${params.toString()}`, { cache: "no-store" });
    const json = await res.json();
    if (json.ok && Array.isArray(json.data)) {
      setSales(json.data);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-primary">{t.pos.salesHistoryTitle}</h1>
          <p className="text-sm text-muted-foreground">{t.pos.salesHistorySubtitle}</p>
        </div>

        <Button asChild className="bg-accent text-accent-foreground hover:bg-accent/90">
          <Link href="/pos">
            <Plus className="mr-1.5 h-4 w-4" />
            New POS Sale
          </Link>
        </Button>
      </div>

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  void reload(e.target.value, statusFilter);
                }}
                placeholder="Search invoice # or customer name/phone..."
                className="pl-9"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                void reload(search, e.target.value);
              }}
              className="h-10 rounded-md border border-input bg-card px-3 text-sm"
            >
              <option value="">All Statuses</option>
              <option value="COMPLETED">Completed</option>
              <option value="HELD">Held</option>
              <option value="PARTIALLY_RETURNED">Partially Returned</option>
              <option value="RETURNED">Returned</option>
              <option value="CANCELLED">Cancelled (Void)</option>
            </select>
          </div>

          {sales.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title={t.common.noData}
              description="Complete a sale on the POS Counter to view receipts here."
            />
          ) : (
            <>
              {/* Mobile Sales Cards */}
              <div className="space-y-3 md:hidden">
                {sales.map((s) => (
                  <div
                    key={s.id}
                    className="space-y-2 rounded-xl border border-border bg-[#F4F7FA]/60 p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-sm font-bold text-primary">
                          {s.invoiceNumber || "HELD DRAFT"}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {new Date(s.saleDate).toLocaleString("en-IN", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}{" "}
                          · {s.customer?.name || t.pos.walkInCustomer}
                        </div>
                      </div>
                      <Badge
                        variant={s.status === "CANCELLED" ? "destructive" : "outline"}
                        className="shrink-0 text-[11px]"
                      >
                        {s.status}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between border-t border-border/60 pt-2">
                      <div className="text-xs text-muted-foreground">
                        {Number(s.creditAmount) > 0 ? (
                          <span className="font-semibold text-amber-700">
                            Udhaar: <MoneyDisplay amount={s.creditAmount} />
                          </span>
                        ) : (
                          `Cashier: ${s.cashierName}`
                        )}
                      </div>
                      <span className="text-base font-extrabold tabular-nums text-primary">
                        <MoneyDisplay amount={s.grandTotal} />
                      </span>
                    </div>
                    {s.status === "HELD" ? (
                      <Button asChild size="sm" variant="outline" className="h-10 w-full bg-white">
                        <Link href={`/pos?resumeId=${s.id}`}>Resume at POS</Link>
                      </Button>
                    ) : (
                      <Button asChild size="sm" variant="outline" className="h-10 w-full bg-white">
                        <Link href={`/sales/${s.id}`}>Receipt / Return</Link>
                      </Button>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice #</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Cashier</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Udhaar</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sales.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-mono font-semibold text-primary">
                          {s.invoiceNumber || "HELD DRAFT"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(s.saleDate).toLocaleString("en-IN", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </TableCell>
                        <TableCell className="text-sm text-primary">
                          {s.customer?.name || t.pos.walkInCustomer}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {s.cashierName}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          <MoneyDisplay amount={s.grandTotal} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-amber-700">
                          {Number(s.creditAmount) > 0 ? <MoneyDisplay amount={s.creditAmount} /> : "—"}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={s.status === "CANCELLED" ? "destructive" : "outline"}
                            className="text-xs"
                          >
                            {s.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {s.status === "HELD" ? (
                            <Button asChild size="sm" variant="outline">
                              <Link href={`/pos?resumeId=${s.id}`}>Resume at POS</Link>
                            </Button>
                          ) : (
                            <Button asChild size="sm" variant="outline">
                              <Link href={`/sales/${s.id}`}>Receipt / Return</Link>
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
