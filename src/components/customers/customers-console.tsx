"use client";

import * as React from "react";
import Link from "next/link";
import { BookOpen, IndianRupee, Plus, Search } from "lucide-react";
import { CollectUdhaarDialog } from "@/components/customers/collect-udhaar-dialog";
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

export interface CustomerDirectoryRow {
  id: string;
  name: string;
  phone: string | null;
  creditLimit: string | null;
  paymentTermsDays: number;
  currentBalance: string;
  overdueAmount: string;
  isOverdue: boolean;
  oldestDueDate: string | null;
  isActive: boolean;
}

function AddCustomerForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: () => void;
}) {
  const { t } = useLocale();
  const { toast } = useToast();
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [creditLimit, setCreditLimit] = React.useState("");
  const [termsDays, setTermsDays] = React.useState("15");
  const [openingBalance, setOpeningBalance] = React.useState("0.00");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/customers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || null,
          address: address.trim() || null,
          creditLimit: creditLimit.trim() || null,
          paymentTermsDays: Number(termsDays || 15),
          openingBalance: openingBalance.trim() || "0.00",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to add customer");
        setSubmitting(false);
        return;
      }
      toast({ title: "Customer added", description: json.data.name });
      onCreated();
    } catch {
      setErrorMsg("Network error creating customer");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {errorMsg ? (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Customer Full Name *</label>
        <Input value={name} onChange={(e) => setName(e.target.value)} required />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">Phone (Optional)</label>
          <Input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="9820012345"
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

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">
            Credit Limit ₹ (Blank = Unlimited)
          </label>
          <Input
            type="number"
            step="0.01"
            min="0"
            value={creditLimit}
            onChange={(e) => setCreditLimit(e.target.value)}
            placeholder="e.g. 5000.00"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-primary">
            Opening Udhaar Balance (₹)
          </label>
          <Input
            type="number"
            step="0.01"
            min="0"
            value={openingBalance}
            onChange={(e) => setOpeningBalance(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-primary">Address / Landmark</label>
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Near Ganesh Mandir, Sector 4"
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
          {submitting ? "Saving..." : t.customers.addCustomer}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CustomersConsole({
  initialCustomers,
  initialSummary,
}: {
  initialCustomers: CustomerDirectoryRow[];
  initialSummary: { totalReceivable: string; overdueCount: number };
}) {
  const { t } = useLocale();
  const [customers, setCustomers] = React.useState(initialCustomers);
  const [summary, setSummary] = React.useState(initialSummary);
  const [search, setSearch] = React.useState("");
  const [hasBalance, setHasBalance] = React.useState(false);
  const [overdueOnly, setOverdueOnly] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  const [collectTarget, setCollectTarget] = React.useState<CustomerDirectoryRow | null>(null);

  const reload = async (
    nextSearch = search,
    nextHasBalance = hasBalance,
    nextOverdue = overdueOnly,
  ) => {
    const params = new URLSearchParams({ pageSize: "100" });
    if (nextSearch.trim()) params.set("search", nextSearch.trim());
    if (nextHasBalance) params.set("hasBalance", "true");
    if (nextOverdue) params.set("overdueOnly", "true");

    const res = await fetch(`/api/v1/customers?${params.toString()}`, { cache: "no-store" });
    const json = await res.json();
    if (json.ok && json.data) {
      setCustomers(json.data.items);
      setSummary(json.data.summary);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-primary">{t.customers.title}</h1>
          <p className="text-sm text-muted-foreground">{t.customers.subtitle}</p>
        </div>

        <Button
          type="button"
          onClick={() => setAddOpen(true)}
          className="bg-accent text-accent-foreground hover:bg-accent/90"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {t.customers.addCustomer}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              {t.customers.totalReceivable}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-primary">
              <MoneyDisplay amount={summary.totalReceivable} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              {t.customers.overdueCustomers}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-destructive">
              {summary.overdueCount}
            </p>
          </CardContent>
        </Card>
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
                  void reload(e.target.value, hasBalance, overdueOnly);
                }}
                placeholder="Search customer by name or phone..."
                className="pl-9"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-primary">
              <input
                type="checkbox"
                checked={hasBalance}
                onChange={(e) => {
                  setHasBalance(e.target.checked);
                  void reload(search, e.target.checked, overdueOnly);
                }}
                className="h-4 w-4 accent-[#16B8A6]"
              />
              {t.customers.hasBalanceOnly}
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-primary">
              <input
                type="checkbox"
                checked={overdueOnly}
                onChange={(e) => {
                  setOverdueOnly(e.target.checked);
                  void reload(search, hasBalance, e.target.checked);
                }}
                className="h-4 w-4 accent-[#16B8A6]"
              />
              {t.customers.overdueOnly}
            </label>
          </div>

          {customers.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title={t.common.noData}
              description="Walk-in cash customers do not require registration. Add regular customers here for Udhaar credit."
            />
          ) : (
            <>
              {/* Mobile Khata cards */}
              <div className="space-y-3 md:hidden">
                {customers.map((c) => {
                  const hasDue = Number(c.currentBalance) > 0;
                  return (
                    <div
                      key={c.id}
                      className="space-y-2.5 rounded-xl border border-border bg-[#F4F7FA]/60 p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-bold text-primary">{c.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {c.phone || "No phone"} · Limit:{" "}
                            {c.creditLimit !== null ? `₹${c.creditLimit}` : "Unlimited"}
                          </div>
                        </div>
                        {c.isOverdue ? (
                          <Badge variant="destructive" className="shrink-0">
                            Overdue ₹{c.overdueAmount}
                          </Badge>
                        ) : hasDue ? (
                          <Badge className="shrink-0 bg-amber-100 text-amber-800 hover:bg-amber-100">
                            Active Khata
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="shrink-0">
                            Settled
                          </Badge>
                        )}
                      </div>

                      <div className="flex items-baseline justify-between border-t border-border/60 pt-2">
                        <span className="text-xs text-muted-foreground">Udhaar Balance</span>
                        <span
                          className={`text-lg font-extrabold tabular-nums ${
                            hasDue ? "text-amber-700" : "text-emerald-700"
                          }`}
                        >
                          <MoneyDisplay amount={c.currentBalance} />
                        </span>
                      </div>

                      <div className="flex gap-2">
                        {hasDue ? (
                          <Button
                            type="button"
                            size="sm"
                            className="h-10 flex-1 bg-[#16B8A6] text-white hover:bg-[#13a090]"
                            onClick={() => setCollectTarget(c)}
                          >
                            <IndianRupee className="mr-1 h-3.5 w-3.5" />
                            Collect
                          </Button>
                        ) : null}
                        <Button asChild size="sm" variant="outline" className="h-10 flex-1 bg-white">
                          <Link href={`/customers/${c.id}`}>Khata Ledger</Link>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Customer</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead className="text-right">Credit Limit</TableHead>
                      <TableHead className="text-right">Udhaar Balance</TableHead>
                      <TableHead>Overdue Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customers.map((c) => {
                      const hasDue = Number(c.currentBalance) > 0;
                      return (
                        <TableRow key={c.id}>
                          <TableCell className="font-medium text-primary">{c.name}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {c.phone || "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {c.creditLimit !== null ? <MoneyDisplay amount={c.creditLimit} /> : "Unlimited"}
                          </TableCell>
                          <TableCell
                            className={`text-right font-semibold tabular-nums ${
                              hasDue ? "text-amber-700" : "text-emerald-700"
                            }`}
                          >
                            <MoneyDisplay amount={c.currentBalance} />
                          </TableCell>
                          <TableCell>
                            {c.isOverdue ? (
                              <Badge variant="destructive">Overdue ₹{c.overdueAmount}</Badge>
                            ) : hasDue ? (
                              <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">
                                Active Khata
                              </Badge>
                            ) : (
                              <Badge variant="outline">Settled</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1.5">
                              {hasDue ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  className="bg-accent text-accent-foreground hover:bg-accent/90"
                                  onClick={() => setCollectTarget(c)}
                                >
                                  <IndianRupee className="mr-1 h-3.5 w-3.5" />
                                  Collect
                                </Button>
                              ) : null}
                              <Button asChild size="sm" variant="outline">
                                <Link href={`/customers/${c.id}`}>Khata Ledger</Link>
                              </Button>
                            </div>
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

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-lg bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">{t.customers.addCustomer}</DialogTitle>
            <DialogDescription>
              Optional Day-1 opening Udhaar balance posts cleanly to Receivables (1200) and Equity (3000).
            </DialogDescription>
          </DialogHeader>
          {addOpen ? (
            <AddCustomerForm
              onCancel={() => setAddOpen(false)}
              onCreated={() => {
                setAddOpen(false);
                void reload();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <CollectUdhaarDialog
        open={collectTarget !== null}
        onOpenChange={(v) => {
          if (!v) setCollectTarget(null);
        }}
        customer={collectTarget}
        onSuccess={() => void reload()}
      />
    </div>
  );
}
