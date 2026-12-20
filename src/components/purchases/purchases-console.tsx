"use client";

import * as React from "react";
import Link from "next/link";
import { Plus, Receipt } from "lucide-react";
import { PurchaseSubnav } from "@/components/purchases/purchase-subnav";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocale } from "@/i18n/locale-provider";

interface PurchaseListRow {
  id: string;
  purchaseNumber: string;
  supplierId: string;
  supplierName: string;
  supplierInvoiceNo: string | null;
  invoiceDate: string;
  dueDate: string | null;
  grandTotal: string;
  paidAmount: string;
  balanceDue: string;
  status: string;
  itemCount: number;
}

export function PurchasesConsole({
  initialPurchases,
  suppliers,
}: {
  initialPurchases: PurchaseListRow[];
  suppliers: Array<{ id: string; name: string }>;
}) {
  const { t } = useLocale();
  const [purchases, setPurchases] = React.useState(initialPurchases);
  const [supplierFilter, setSupplierFilter] = React.useState("");

  const handleFilterChange = async (nextSupplierId: string) => {
    setSupplierFilter(nextSupplierId);
    const params = new URLSearchParams({ pageSize: "50" });
    if (nextSupplierId) params.set("supplierId", nextSupplierId);

    const res = await fetch(`/api/v1/purchases?${params.toString()}`, { cache: "no-store" });
    const json = await res.json();
    if (json.ok && Array.isArray(json.data)) {
      setPurchases(json.data);
    }
  };

  return (
    <div className="space-y-6">
      <PurchaseSubnav active="purchases" />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <select
          value={supplierFilter}
          onChange={(e) => void handleFilterChange(e.target.value)}
          className="h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground sm:w-72"
        >
          <option value="">All Suppliers</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <Button asChild className="bg-accent text-accent-foreground hover:bg-accent/90">
          <Link href="/purchases/new">
            <Plus className="mr-1.5 h-4 w-4" />
            {t.purchases.newPurchaseBtn}
          </Link>
        </Button>
      </div>

      <Card>
        <CardContent className="p-4">
          {purchases.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title={t.common.noData}
              description="Record your first supplier purchase bill to add stock and update WAC."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.purchases.purchaseNumber}</TableHead>
                    <TableHead>{t.purchases.supplier}</TableHead>
                    <TableHead>{t.purchases.supplierInvoiceNo}</TableHead>
                    <TableHead>{t.purchases.invoiceDate}</TableHead>
                    <TableHead className="text-right">{t.purchases.grandTotal}</TableHead>
                    <TableHead className="text-right">{t.purchases.balanceDue}</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {purchases.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-mono font-semibold text-primary">
                        {p.purchaseNumber}
                      </TableCell>
                      <TableCell className="font-medium text-primary">{p.supplierName}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {p.supplierInvoiceNo || "—"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(p.invoiceDate).toLocaleDateString("en-IN")}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        <MoneyDisplay amount={p.grandTotal} />
                      </TableCell>
                      <TableCell
                        className={`text-right font-semibold tabular-nums ${
                          Number(p.balanceDue) > 0 ? "text-amber-700" : "text-emerald-700"
                        }`}
                      >
                        <MoneyDisplay amount={p.balanceDue} />
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">
                          {p.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/purchases/${p.id}`}>View / Return</Link>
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
    </div>
  );
}
