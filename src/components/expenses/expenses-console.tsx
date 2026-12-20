"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ExternalLink,
  FileText,
  Paperclip,
  Plus,
  Receipt,
  Tags,
  Wallet,
} from "lucide-react";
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

export interface ExpenseCategoryItem {
  id: string;
  code: string;
  name: string;
  accountCode: string;
  accountName: string;
  isSystem: boolean;
}

export interface ExpenseRow {
  id: string;
  expenseNumber: string;
  category: { id: string; name: string; code: string };
  amount: string;
  paymentMethod: "CASH" | "UPI" | "CARD" | "BANK_TRANSFER";
  referenceNumber: string | null;
  payeeName: string | null;
  expenseDate: string;
  notes: string | null;
  attachmentUrl: string | null;
  status: "POSTED" | "VOIDED";
  voidReason: string | null;
  createdByName: string;
}

export interface ExpenseSummaryData {
  totalPostedAmount: string;
  byCategory: Array<{ categoryId: string; categoryName: string; total: string }>;
}

const CHANNEL_BADGE: Record<ExpenseRow["paymentMethod"], string> = {
  CASH: "bg-emerald-50 text-emerald-700 border-emerald-200",
  UPI: "bg-teal-50 text-teal-700 border-teal-200",
  CARD: "bg-blue-50 text-blue-700 border-blue-200",
  BANK_TRANSFER: "bg-slate-100 text-slate-700 border-slate-300",
};

function AddExpenseForm({
  categories,
  todayIso,
  isRegisterOpen,
  onCancel,
  onCreated,
}: {
  categories: ExpenseCategoryItem[];
  todayIso: string;
  isRegisterOpen: boolean;
  onCancel: () => void;
  onCreated: () => void;
}) {
  const { toast } = useToast();
  const [categoryId, setCategoryId] = React.useState(categories[0]?.id ?? "");
  const [amount, setAmount] = React.useState("");
  const [paymentMethod, setPaymentMethod] = React.useState<
    "CASH" | "UPI" | "CARD" | "BANK_TRANSFER"
  >(isRegisterOpen ? "CASH" : "UPI");
  const [expenseDate, setExpenseDate] = React.useState(todayIso);
  const [payeeName, setPayeeName] = React.useState("");
  const [referenceNumber, setReferenceNumber] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [attachmentUrl, setAttachmentUrl] = React.useState("");
  const [attachmentName, setAttachmentName] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorCode, setErrorCode] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
    if (!allowedTypes.includes(file.type)) {
      setErrorMsg("Receipt attachment must be JPEG, PNG, WebP, or PDF.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg("Receipt attachment must not exceed 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAttachmentUrl(reader.result);
        setAttachmentName(file.name);
        setErrorMsg(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setErrorCode(null);

    try {
      const res = await fetch("/api/v1/expenses", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          categoryId,
          amount: amount.trim(),
          paymentMethod,
          expenseDate: expenseDate ? `${expenseDate}T12:00:00.000+05:30` : undefined,
          payeeName: payeeName.trim() || null,
          referenceNumber: referenceNumber.trim() || null,
          notes: notes.trim() || null,
          attachmentUrl: attachmentUrl.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorCode(json?.error?.code ?? null);
        setErrorMsg(json?.error?.message || "Failed to record expense");
        setSubmitting(false);
        return;
      }

      toast({
        title: "Expense recorded",
        description: `${json.data.expenseNumber} — ₹${json.data.amount}`,
      });
      onCreated();
    } catch {
      setErrorMsg("Network error while saving expense");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {!isRegisterOpen && paymentMethod === "CASH" ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Cash register is currently closed — cash expense will post to Cashbook (GL 1000)
              outside a shift, or open the register first to include it in today&apos;s drawer
              count.
            </span>
          </div>
          <Link
            href="/cashbook"
            className="shrink-0 font-semibold text-navy underline hover:text-[#16B8A6]"
          >
            Open Register
          </Link>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Category *</label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            required
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-navy"
          >
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Amount (INR) *</label>
          <Input
            type="number"
            step="0.01"
            min="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="500.00"
            required
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Payment Method *</label>
          <select
            value={paymentMethod}
            onChange={(e) =>
              setPaymentMethod(e.target.value as "CASH" | "UPI" | "CARD" | "BANK_TRANSFER")
            }
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-navy"
          >
            <option value="CASH">Cash Drawer (Galla)</option>
            <option value="UPI">UPI / QR Bank</option>
            <option value="CARD">Card</option>
            <option value="BANK_TRANSFER">Bank Transfer / NEFT</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Expense Date *</label>
          <Input
            type="date"
            value={expenseDate}
            onChange={(e) => setExpenseDate(e.target.value)}
            required
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Paid To (Payee)</label>
          <Input
            value={payeeName}
            onChange={(e) => setPayeeName(e.target.value)}
            placeholder="e.g., MSEB / Landlord / Staff"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Reference / Bill No.</label>
          <Input
            value={referenceNumber}
            onChange={(e) => setReferenceNumber(e.target.value)}
            placeholder="UTR / Receipt #"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-navy">Notes</label>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Description of shop expense..."
        />
      </div>

      <div className="space-y-1.5 rounded-lg border border-border bg-[#F4F7FA] p-3">
        <label className="flex items-center gap-1.5 text-xs font-medium text-navy">
          <Paperclip className="h-3.5 w-3.5 text-[#16B8A6]" />
          Receipt Attachment (JPEG, PNG, PDF up to 2 MB or URL)
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={handleFileChange}
            className="text-xs text-muted-foreground file:mr-2 file:rounded-md file:border file:border-border file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-navy hover:file:bg-accent"
          />
          {attachmentName ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {attachmentName}
            </span>
          ) : null}
        </div>
        <Input
          value={attachmentUrl.startsWith("data:") ? "" : attachmentUrl}
          onChange={(e) => {
            setAttachmentUrl(e.target.value);
            setAttachmentName(null);
          }}
          placeholder="...or paste receipt URL (https://...)"
          className="bg-white text-xs"
        />
      </div>

      {errorMsg ? (
        <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">
          {errorMsg}
          {errorCode === "DAY_REGISTER_CLOSED" ? (
            <Link href="/cashbook" className="ml-2 font-semibold underline">
              Go to Cashbook to Open Register →
            </Link>
          ) : null}
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting} className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
          {submitting ? "Saving..." : "Save Expense"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function AddCategoryForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (cat: ExpenseCategoryItem) => void;
}) {
  const { toast } = useToast();
  const [name, setName] = React.useState("");
  const [code, setCode] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const normalizedCode = (code.trim() || name.trim().replace(/[^a-zA-Z0-9]+/g, "_"))
        .toUpperCase()
        .slice(0, 24);
      const res = await fetch("/api/v1/expense-categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          code: normalizedCode,
          accountCode: "6300",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to add category");
        setSubmitting(false);
        return;
      }
      toast({ title: "Category added", description: json.data.name });
      onCreated(json.data);
    } catch {
      setErrorMsg("Network error");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1">
        <label className="text-xs font-medium text-navy">Category Name *</label>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Tea & Staff Snacks"
          required
        />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-navy">Short Code *</label>
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="e.g., STAFF_TEA"
        />
      </div>
      {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting} className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
          {submitting ? "Creating..." : "Create Category"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function VoidExpenseForm({
  expense,
  onCancel,
  onVoided,
}: {
  expense: ExpenseRow;
  onCancel: () => void;
  onVoided: () => void;
}) {
  const { t } = useLocale();
  const { toast } = useToast();
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/v1/expenses/${expense.id}/void`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to void expense");
        setSubmitting(false);
        return;
      }
      toast({
        title: "Expense reversed",
        description: `${expense.expenseNumber} voided with GL & cashbook reversal.`,
      });
      onVoided();
    } catch {
      setErrorMsg("Network error");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        Voiding <span className="font-semibold">{expense.expenseNumber}</span> (
        <MoneyDisplay amount={expense.amount} />) creates an accounting reversal and refunds{" "}
        {expense.paymentMethod} cashbook balance without deleting historical audit records.
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-navy">Reversal Reason *</label>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t.expenses.voidReasonPlaceholder}
          minLength={3}
          required
        />
      </div>
      {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting} variant="destructive">
          {submitting ? "Reversing..." : t.expenses.voidExpense}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ExpensesConsole({
  initialExpenses,
  initialSummary,
  initialCategories,
  todayIso,
  isRegisterOpen,
  canWriteExpense,
  canManageSettings,
}: {
  initialExpenses: ExpenseRow[];
  initialSummary: ExpenseSummaryData;
  initialCategories: ExpenseCategoryItem[];
  todayIso: string;
  isRegisterOpen: boolean;
  canWriteExpense: boolean;
  canManageSettings: boolean;
}) {
  const { t } = useLocale();
  const [expenses, setExpenses] = React.useState<ExpenseRow[]>(initialExpenses);
  const [summary, setSummary] = React.useState<ExpenseSummaryData>(initialSummary);
  const [categories, setCategories] = React.useState<ExpenseCategoryItem[]>(initialCategories);
  const [categoryFilter, setCategoryFilter] = React.useState("");
  const [methodFilter, setMethodFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"POSTED" | "VOIDED" | "all">("all");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [loading, setLoading] = React.useState(false);

  const [addOpen, setAddOpen] = React.useState(false);
  const [categoryOpen, setCategoryOpen] = React.useState(false);
  const [voidTarget, setVoidTarget] = React.useState<ExpenseRow | null>(null);

  const loadExpenses = React.useCallback(
    async (opts?: {
      categoryId?: string;
      paymentMethod?: string;
      status?: "POSTED" | "VOIDED" | "all";
      from?: string;
      to?: string;
    }) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ pageSize: "100" });
        const cat = opts?.categoryId ?? categoryFilter;
        const pm = opts?.paymentMethod ?? methodFilter;
        const st = opts?.status ?? statusFilter;
        const fd = opts?.from ?? fromDate;
        const td = opts?.to ?? toDate;
        if (cat) params.set("categoryId", cat);
        if (pm) params.set("paymentMethod", pm);
        if (st) params.set("status", st);
        if (fd) params.set("fromDate", fd);
        if (td) params.set("toDate", td);

        const res = await fetch(`/api/v1/expenses?${params.toString()}`);
        const json = await res.json();
        if (res.ok && json.ok) {
          setExpenses(json.data.items);
          setSummary(json.data.summary);
        }
      } finally {
        setLoading(false);
      }
    },
    [categoryFilter, methodFilter, statusFilter, fromDate, toDate],
  );

  return (
    <div className="space-y-5">
      {/* Sub-navigation between Operating Expenses & Cashbook */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
        <div className="flex items-center gap-2">
          <Link
            href="/expenses"
            className="inline-flex items-center gap-2 rounded-lg bg-[#16B8A6] px-3.5 py-1.5 text-sm font-semibold text-white shadow-xs"
          >
            <Receipt className="h-4 w-4" />
            {t.expenses.tabExpenses}
          </Link>
          <Link
            href="/cashbook"
            className="inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium text-navy hover:bg-[#F4F7FA]"
          >
            <Wallet className="h-4 w-4 text-[#16B8A6]" />
            {t.expenses.tabCashbook}
          </Link>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium ${
              isRegisterOpen ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${isRegisterOpen ? "bg-emerald-500" : "bg-amber-500"}`}
            />
            {isRegisterOpen ? t.cashbook.registerOpen : t.cashbook.registerClosed}
          </span>
        </div>
      </div>

      {/* Header + Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy">{t.expenses.title}</h1>
          <p className="text-sm text-muted-foreground">{t.expenses.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManageSettings ? (
            <Button variant="outline" onClick={() => setCategoryOpen(true)}>
              <Tags className="mr-1.5 h-4 w-4 text-navy" />
              {t.expenses.addCategory}
            </Button>
          ) : null}
          {canWriteExpense ? (
            <Button
              onClick={() => setAddOpen(true)}
              className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
            >
              <Plus className="mr-1.5 h-4 w-4" />
              {t.expenses.addExpense}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Owner Drawings separation reminder */}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs text-navy">
        <span>{t.expenses.ownerNotice}</span>
        <Link href="/cashbook?tab=owner" className="font-semibold text-[#0d9488] hover:underline">
          Owner Drawings →
        </Link>
      </div>

      {/* Summary & Category Strip */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card className="border-border bg-[#172B4D] text-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-300">{t.expenses.totalPosted}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-white">
              <MoneyDisplay amount={summary.totalPostedAmount} />
            </p>
            <p className="mt-1 text-[11px] text-teal-300">Operating Expenses (GL 6300)</p>
          </CardContent>
        </Card>
        <Card className="border-border bg-white md:col-span-3">
          <CardContent className="p-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Category Breakdown
            </p>
            {summary.byCategory.length === 0 ? (
              <p className="text-sm text-muted-foreground">No posted expenses in current view.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {summary.byCategory.map((cat) => (
                  <button
                    key={cat.categoryId}
                    type="button"
                    onClick={() => {
                      const next = categoryFilter === cat.categoryId ? "" : cat.categoryId;
                      setCategoryFilter(next);
                      void loadExpenses({ categoryId: next });
                    }}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                      categoryFilter === cat.categoryId
                        ? "border-[#16B8A6] bg-teal-50 font-semibold text-navy"
                        : "border-border bg-[#F4F7FA] text-navy hover:bg-slate-100"
                    }`}
                  >
                    <span>{cat.categoryName}</span>
                    <span className="font-semibold tabular-nums">
                      <MoneyDisplay amount={cat.total} />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card className="border-border bg-white">
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <select
            value={categoryFilter}
            onChange={(e) => {
              const v = e.target.value;
              setCategoryFilter(v);
              void loadExpenses({ categoryId: v });
            }}
            className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
          >
            <option value="">All Categories</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>

          <select
            value={methodFilter}
            onChange={(e) => {
              const v = e.target.value;
              setMethodFilter(v);
              void loadExpenses({ paymentMethod: v });
            }}
            className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
          >
            <option value="">All Payment Methods</option>
            <option value="CASH">Cash</option>
            <option value="UPI">UPI</option>
            <option value="CARD">Card</option>
            <option value="BANK_TRANSFER">Bank Transfer</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              const v = e.target.value as "POSTED" | "VOIDED" | "all";
              setStatusFilter(v);
              void loadExpenses({ status: v });
            }}
            className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
          >
            <option value="all">All Statuses</option>
            <option value="POSTED">Posted Only</option>
            <option value="VOIDED">Voided Only</option>
          </select>

          <Input
            type="date"
            value={fromDate}
            onChange={(e) => {
              const v = e.target.value;
              setFromDate(v);
              void loadExpenses({ from: v });
            }}
            aria-label="From Date"
            className="h-9 text-xs"
          />

          <Input
            type="date"
            value={toDate}
            onChange={(e) => {
              const v = e.target.value;
              setToDate(v);
              void loadExpenses({ to: v });
            }}
            aria-label="To Date"
            className="h-9 text-xs"
          />
        </CardContent>
      </Card>

      {/* Expenses Table */}
      <Card className="border-border bg-white">
        <CardContent className="p-0">
          {expenses.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={Receipt}
                title="No operating expenses recorded"
                description="Log rent, electricity, staff salary, transport, and shop expenses here."
                action={
                  canWriteExpense ? (
                    <Button
                      onClick={() => setAddOpen(true)}
                      className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
                    >
                      <Plus className="mr-1.5 h-4 w-4" />
                      {t.expenses.addExpense}
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <>
              {/* Mobile Expense Cards */}
              <div className="space-y-3 p-3 md:hidden">
                {expenses.map((row) => (
                  <div
                    key={row.id}
                    className={`space-y-2 rounded-xl border border-border bg-[#F4F7FA]/60 p-3.5 ${
                      row.status === "VOIDED" ? "opacity-60" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="bg-white text-xs text-navy">
                            {row.category.name}
                          </Badge>
                          <Badge variant="outline" className={CHANNEL_BADGE[row.paymentMethod]}>
                            {row.paymentMethod}
                          </Badge>
                        </div>
                        <div className="mt-1 text-xs font-semibold text-navy">
                          {row.payeeName || row.expenseNumber}
                        </div>
                        {row.notes ? (
                          <div className="text-xs text-muted-foreground">{row.notes}</div>
                        ) : null}
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-base font-extrabold tabular-nums text-navy">
                          <MoneyDisplay amount={row.amount} />
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {new Date(row.expenseDate).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-border/60 pt-2">
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {row.expenseNumber}
                      </span>
                      <div className="flex items-center gap-2">
                        {row.attachmentUrl ? (
                          <a
                            href={row.attachmentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#0d9488]"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            Receipt
                          </a>
                        ) : null}
                        {row.status === "POSTED" && canWriteExpense ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 border-red-200 bg-white text-xs text-red-600 hover:bg-red-50"
                            onClick={() => setVoidTarget(row)}
                          >
                            <Ban className="mr-1 h-3.5 w-3.5" />
                            Void
                          </Button>
                        ) : (
                          <Badge variant="destructive" className="text-[11px]">
                            {row.status}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Expenses Table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-[#F4F7FA]">
                      <TableHead>Expense #</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Payee & Notes</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {expenses.map((row) => (
                      <TableRow key={row.id} className={row.status === "VOIDED" ? "opacity-60" : ""}>
                        <TableCell className="font-mono text-xs font-semibold text-navy">
                          {row.expenseNumber}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(row.expenseDate).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs text-navy">
                            {row.category.name}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-xs text-xs">
                          <div className="font-medium text-navy">{row.payeeName || "—"}</div>
                          {row.notes ? (
                            <div className="truncate text-muted-foreground">{row.notes}</div>
                          ) : null}
                          {row.voidReason ? (
                            <div className="text-red-600">Voided: {row.voidReason}</div>
                          ) : null}
                          {row.attachmentUrl ? (
                            <a
                              href={row.attachmentUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#0d9488] hover:underline"
                            >
                              <FileText className="h-3 w-3" />
                              Receipt
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={CHANNEL_BADGE[row.paymentMethod]}>
                            {row.paymentMethod}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-semibold text-navy">
                          <MoneyDisplay amount={row.amount} />
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={row.status === "POSTED" ? "secondary" : "destructive"}
                            className={
                              row.status === "POSTED"
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-red-50 text-red-700"
                            }
                          >
                            {row.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {row.status === "POSTED" && canWriteExpense ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs text-red-600 hover:bg-red-50 hover:text-red-700"
                              onClick={() => setVoidTarget(row)}
                            >
                              <Ban className="mr-1 h-3.5 w-3.5" />
                              Void
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
          {loading ? (
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              Refreshing expenses...
            </p>
          ) : null}
        </CardContent>
      </Card>

      {/* Add Expense Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-navy">{t.expenses.addExpense}</DialogTitle>
            <DialogDescription>
              Posts an operating expense to GL & updates cashbook immediately.
            </DialogDescription>
          </DialogHeader>
          {addOpen ? (
            <AddExpenseForm
              categories={categories}
              todayIso={todayIso}
              isRegisterOpen={isRegisterOpen}
              onCancel={() => setAddOpen(false)}
              onCreated={() => {
                setAddOpen(false);
                void loadExpenses();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Add Custom Category Dialog */}
      <Dialog open={categoryOpen} onOpenChange={setCategoryOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-navy">{t.expenses.addCategory}</DialogTitle>
            <DialogDescription>
              Create an additional shop expense category mapped to Operating Expenses (6300).
            </DialogDescription>
          </DialogHeader>
          {categoryOpen ? (
            <AddCategoryForm
              onCancel={() => setCategoryOpen(false)}
              onCreated={(cat) => {
                setCategories((prev) => [...prev, cat].sort((a, b) => a.name.localeCompare(b.name)));
                setCategoryOpen(false);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Void Expense Dialog */}
      <Dialog open={Boolean(voidTarget)} onOpenChange={(open) => !open && setVoidTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-navy">{t.expenses.voidExpense}</DialogTitle>
            <DialogDescription>Reverses the expense cleanly with full audit trail.</DialogDescription>
          </DialogHeader>
          {voidTarget ? (
            <VoidExpenseForm
              expense={voidTarget}
              onCancel={() => setVoidTarget(null)}
              onVoided={() => {
                setVoidTarget(null);
                void loadExpenses();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
