"use client";

import * as React from "react";
import Link from "next/link";
import { Plus, Search, Users } from "lucide-react";
import { PurchaseSubnav } from "@/components/purchases/purchase-subnav";
import { EmptyState } from "@/components/shared/empty-state";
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

export interface SupplierSummaryRow {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  defaultPaymentTermsDays: number;
  currentPayableBalance: string;
  isActive: boolean;
}

function AddSupplierForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: () => void;
}) {
  const { t } = useLocale();
  const { toast } = useToast();
  const [name, setName] = React.useState("");
  const [contactPerson, setContactPerson] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [gstin, setGstin] = React.useState("");
  const [termsDays, setTermsDays] = React.useState("0");
  const [openingBalance, setOpeningBalance] = React.useState("0.00");
  const [address, setAddress] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/v1/suppliers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          name: name.trim(),
          contactPerson: contactPerson.trim() || null,
          phone: phone.trim() || null,
          gstin: gstin.trim().toUpperCase() || null,
          defaultPaymentTermsDays: Number(termsDays || 0),
          openingBalance: openingBalance.trim() || "0.00",
          address: address.trim() || null,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to add supplier");
        setSubmitting(false);
        return;
      }

      toast({ title: "Supplier added", description: json.data.name });
      onCreated();
    } catch {
      setErrorMsg("Network error creating supplier");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {errorMsg ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Supplier / Distributor Name *</label>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Metro Wholesale Distributors"
          required
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Contact Person</label>
          <Input
            value={contactPerson}
            onChange={(e) => setContactPerson(e.target.value)}
            placeholder="e.g. Suresh Gupta"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Phone</label>
          <Input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="9820012345"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">GSTIN (Optional)</label>
          <Input
            value={gstin}
            onChange={(e) => setGstin(e.target.value.toUpperCase())}
            placeholder="27AAACM1234F1Z5"
            maxLength={15}
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Credit Terms (Days)</label>
          <Input
            type="number"
            min="0"
            max="365"
            value={termsDays}
            onChange={(e) => setTermsDays(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">
          Opening Payable Balance (₹)
        </label>
        <Input
          type="number"
          step="0.01"
          min="0"
          value={openingBalance}
          onChange={(e) => setOpeningBalance(e.target.value)}
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Address</label>
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="APMC Market Yard, Navi Mumbai"
        />
      </div>

      <DialogFooter className="pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={submitting}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          {submitting ? "Saving..." : t.purchases.newSupplierBtn}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function SuppliersConsole({
  initialSuppliers,
  initialTotalPayable,
}: {
  initialSuppliers: SupplierSummaryRow[];
  initialTotalPayable: string;
}) {
  const { t } = useLocale();
  const [suppliers, setSuppliers] = React.useState(initialSuppliers);
  const [totalPayable, setTotalPayable] = React.useState(initialTotalPayable);
  const [search, setSearch] = React.useState("");
  const [onlyWithBalance, setOnlyWithBalance] = React.useState(false);
  const [dialogOpen, setDialogOpen] = React.useState(false);

  const fetchSuppliers = async (nextSearch = search, nextOnlyBal = onlyWithBalance) => {
    const params = new URLSearchParams({ pageSize: "100" });
    if (nextSearch.trim()) params.set("search", nextSearch.trim());
    if (nextOnlyBal) params.set("hasBalance", "true");

    const res = await fetch(`/api/v1/suppliers?${params.toString()}`, { cache: "no-store" });
    const json = await res.json();
    if (json.ok && json.data) {
      setSuppliers(json.data.items);
      setTotalPayable(json.data.summary.totalPayable);
    }
  };

  return (
    <div className="space-y-6">
      <PurchaseSubnav active="suppliers" />

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <Card className="w-full sm:w-72">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              {t.purchases.totalPayable}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-primary">
              <MoneyDisplay amount={totalPayable} />
            </p>
          </CardContent>
        </Card>

        <Button
          type="button"
          onClick={() => setDialogOpen(true)}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {t.purchases.newSupplierBtn}
        </Button>
      </div>

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  void fetchSuppliers(e.target.value, onlyWithBalance);
                }}
                placeholder="Search supplier by name, phone, or GSTIN..."
                className="pl-9"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-primary">
              <input
                type="checkbox"
                checked={onlyWithBalance}
                onChange={(e) => {
                  setOnlyWithBalance(e.target.checked);
                  void fetchSuppliers(search, e.target.checked);
                }}
                className="h-4 w-4 accent-[#16B8A6]"
              />
              With Outstanding Balance Only
            </label>
          </div>

          {suppliers.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t.common.noData}
              description="Add distributors or wholesalers you buy stock from."
            />
          ) : (
            <>
              {/* Mobile Supplier Cards */}
              <div className="space-y-3 md:hidden">
                {suppliers.map((s) => {
                  const hasBal = Number(s.currentPayableBalance) > 0;
                  return (
                    <div
                      key={s.id}
                      className="space-y-2 rounded-xl border border-border bg-[#F4F7FA]/60 p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-bold text-primary">{s.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {s.phone || "No phone"}
                            {s.gstin ? ` · ${s.gstin}` : ""}
                          </div>
                        </div>
                        <Badge
                          className={
                            s.isActive
                              ? "shrink-0 bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                              : "shrink-0 bg-muted text-muted-foreground"
                          }
                        >
                          {s.isActive ? "Active" : "Inactive"}
                        </Badge>
                      </div>
                      <div className="flex items-baseline justify-between border-t border-border/60 pt-2">
                        <span className="text-xs text-muted-foreground">
                          {s.defaultPaymentTermsDays > 0
                            ? `${s.defaultPaymentTermsDays}d credit`
                            : "Due on receipt"}
                        </span>
                        <span
                          className={`text-base font-extrabold tabular-nums ${
                            hasBal ? "text-amber-700" : "text-primary"
                          }`}
                        >
                          <MoneyDisplay amount={s.currentPayableBalance} />
                        </span>
                      </div>
                      <Button asChild size="sm" variant="outline" className="h-10 w-full bg-white">
                        <Link href={`/suppliers/${s.id}`}>Ledger &amp; Pay</Link>
                      </Button>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.purchases.supplier}</TableHead>
                      <TableHead>Phone / GSTIN</TableHead>
                      <TableHead>Terms</TableHead>
                      <TableHead className="text-right">Payable Balance</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {suppliers.map((s) => {
                      const hasBal = Number(s.currentPayableBalance) > 0;
                      return (
                        <TableRow key={s.id}>
                          <TableCell>
                            <div className="font-medium text-primary">{s.name}</div>
                            {s.contactPerson ? (
                              <div className="text-xs text-muted-foreground">{s.contactPerson}</div>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            <div>{s.phone || "—"}</div>
                            <div className="font-mono">{s.gstin || ""}</div>
                          </TableCell>
                          <TableCell className="text-sm tabular-nums text-muted-foreground">
                            {s.defaultPaymentTermsDays > 0
                              ? `${s.defaultPaymentTermsDays}d credit`
                              : "Due on receipt"}
                          </TableCell>
                          <TableCell
                            className={`text-right font-semibold tabular-nums ${
                              hasBal ? "text-amber-700" : "text-muted-foreground"
                            }`}
                          >
                            <MoneyDisplay amount={s.currentPayableBalance} />
                          </TableCell>
                          <TableCell>
                            <Badge
                              className={
                                s.isActive
                                  ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                                  : "bg-muted text-muted-foreground"
                              }
                            >
                              {s.isActive ? "Active" : "Inactive"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button asChild size="sm" variant="outline">
                              <Link href={`/suppliers/${s.id}`}>Ledger & Pay</Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">{t.purchases.newSupplierBtn}</DialogTitle>
            <DialogDescription>
              Create a supplier account with optional Day-1 opening payable balance.
            </DialogDescription>
          </DialogHeader>
          {dialogOpen ? (
            <AddSupplierForm
              onCancel={() => setDialogOpen(false)}
              onCreated={() => {
                setDialogOpen(false);
                void fetchSuppliers();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
