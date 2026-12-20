"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Lock,
  LockOpen,
  PlusCircle,
  Receipt,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

export interface RegisterStateData {
  isOpen: boolean;
  todayIso: string;
  currentGlCashBalance: string;
  suggestedOpeningCash: string;
  lastClosedSession: {
    id: string;
    businessDate: string;
    countedClosingCash: string;
    varianceAmount: string;
    closedAt: string | null;
  } | null;
  openSession: {
    id: string;
    businessDate: string;
    openedByName: string;
    openedAt: string;
    openingCash: string;
    cashIn: string;
    cashOut: string;
    expectedClosingCash: string;
  } | null;
  heldBillsCount: number;
}

export interface CashbookEntryRow {
  id: string;
  paymentChannel: "CASH" | "UPI" | "CARD" | "BANK_TRANSFER";
  direction: "IN" | "OUT";
  entryType: string;
  amount: string;
  referenceType: string | null;
  referenceId: string | null;
  entryDate: string;
  notes: string | null;
  actorName: string;
}

export interface CashbookSummaryData {
  totalIn: string;
  totalOut: string;
  netFlow: string;
}

export interface OwnerTxRow {
  id: string;
  txType: "OWNER_CAPITAL" | "OWNER_DRAWING";
  paymentChannel: "CASH" | "UPI" | "CARD" | "BANK_TRANSFER";
  amount: string;
  referenceNumber: string | null;
  txDate: string;
  notes: string | null;
  actorName: string;
}

function OpenRegisterForm({
  defaultOpeningCash,
  defaultDate,
  onCancel,
  onOpened,
}: {
  defaultOpeningCash: string;
  defaultDate: string;
  onCancel: () => void;
  onOpened: () => void;
}) {
  const { toast } = useToast();
  const [openingCash, setOpeningCash] = React.useState(defaultOpeningCash);
  const [businessDate, setBusinessDate] = React.useState(defaultDate);
  const [notes, setNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/cash-register/open", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          openingCash: openingCash.trim() || "0.00",
          businessDate,
          notes: notes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to open register");
        setSubmitting(false);
        return;
      }
      toast({
        title: "Register opened",
        description: `Opening Float: ₹${json.data.openingCash}`,
      });
      onOpened();
    } catch {
      setErrorMsg("Network error while opening register");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Opening Cash Float (INR) *</label>
          <Input
            type="number"
            step="0.01"
            min="0"
            value={openingCash}
            onChange={(e) => setOpeningCash(e.target.value)}
            required
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Business Date *</label>
          <Input
            type="date"
            value={businessDate}
            onChange={(e) => setBusinessDate(e.target.value)}
            required
          />
        </div>
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-navy">Notes</label>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Morning shift float..."
        />
      </div>
      {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting} className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
          {submitting ? "Opening..." : "Open Cash Register"}
        </Button>
      </DialogFooter>
    </form>
  );
}

const DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

function CloseDayWizard({
  session,
  heldBillsCount,
  onCancel,
  onClosed,
}: {
  session: NonNullable<RegisterStateData["openSession"]>;
  heldBillsCount: number;
  onCancel: () => void;
  onClosed: () => void;
}) {
  const { toast } = useToast();
  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const [countedCash, setCountedCash] = React.useState(session.expectedClosingCash);
  const [showDenomHelper, setShowDenomHelper] = React.useState(false);
  const [denomCounts, setDenomCounts] = React.useState<Record<number, number>>({});
  const [closingNotes, setClosingNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const expectedNum = Number(session.expectedClosingCash);
  const countedNum = Number(countedCash || 0);
  const varianceNum = Number.isFinite(countedNum) ? Number((countedNum - expectedNum).toFixed(2)) : 0;

  const updateDenom = (denom: number, count: number) => {
    const safe = Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
    const next = { ...denomCounts, [denom]: safe };
    setDenomCounts(next);
    const total = DENOMINATIONS.reduce((acc, d) => acc + d * (next[d] ?? 0), 0);
    setCountedCash(total.toFixed(2));
  };

  const handleCloseRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/cash-register/close", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          countedClosingCash: Number(countedCash || 0).toFixed(2),
          closingNotes: closingNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to close register");
        setSubmitting(false);
        return;
      }
      toast({
        title: "Day Closed Successfully",
        description: `Counted: ₹${json.data.countedClosingCash} • Variance: ₹${json.data.varianceAmount}`,
      });
      onClosed();
    } catch {
      setErrorMsg("Network error while closing register");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleCloseRegister} className="space-y-4">
      {/* Stepper Indicator */}
      <div className="flex items-center gap-2 text-xs font-medium">
        {[1, 2, 3].map((num) => (
          <div
            key={num}
            className={`flex flex-1 items-center justify-center rounded-md py-1.5 ${
              step === num
                ? "bg-[#172B4D] text-white"
                : step > num
                  ? "bg-teal-50 text-[#0d9488]"
                  : "bg-[#F4F7FA] text-muted-foreground"
            }`}
          >
            {num === 1 ? "1. Review Summary" : num === 2 ? "2. Count Cash" : "3. Confirm Variance"}
          </div>
        ))}
      </div>

      {step === 1 ? (
        <div className="space-y-3">
          {heldBillsCount > 0 ? (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                <span>
                  {heldBillsCount} held bill(s) are still pending. Complete or void them on Sales &
                  Returns before closing the day.
                </span>
              </div>
              <Link href="/sales" className="shrink-0 font-semibold underline">
                Open Sales →
              </Link>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              Zero held bills pending. Ready for cash count.
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-border bg-[#F4F7FA] p-4 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Opening Float ({session.businessDate})</span>
              <MoneyDisplay amount={session.openingCash} className="text-navy" />
            </div>
            <div className="flex justify-between text-emerald-700">
              <span>+ Cash Collected (Sales, Udhaar, Refunds)</span>
              <MoneyDisplay amount={session.cashIn} />
            </div>
            <div className="flex justify-between text-red-600">
              <span>− Cash Paid Out (Expenses, Suppliers, Drawings)</span>
              <MoneyDisplay amount={session.cashOut} />
            </div>
            <div className="flex justify-between border-t border-border pt-2 font-bold text-navy">
              <span>Expected Closing Cash</span>
              <MoneyDisplay amount={session.expectedClosingCash} />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={heldBillsCount > 0}
              onClick={() => setStep(2)}
              className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
            >
              Proceed to Cash Count →
            </Button>
          </DialogFooter>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-navy">Physical Counted Cash (INR) *</label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-[#0d9488]"
              onClick={() => setShowDenomHelper((v) => !v)}
            >
              <Calculator className="mr-1 h-3.5 w-3.5" />
              {showDenomHelper ? "Hide Note Counter" : "Use Note Counter"}
            </Button>
          </div>

          {showDenomHelper ? (
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-[#F4F7FA] p-3">
              {DENOMINATIONS.map((d) => (
                <div key={d} className="flex items-center gap-1.5">
                  <span className="w-10 text-xs font-semibold text-navy">₹{d}</span>
                  <Input
                    type="number"
                    min={0}
                    value={denomCounts[d] ?? ""}
                    onChange={(e) => updateDenom(d, Number(e.target.value))}
                    placeholder="0"
                    className="h-8 bg-white text-xs"
                  />
                </div>
              ))}
            </div>
          ) : null}

          <Input
            type="number"
            step="0.01"
            min="0"
            value={countedCash}
            onChange={(e) => setCountedCash(e.target.value)}
            className="text-lg font-bold text-navy"
            required
          />

          <div
            className={`rounded-lg border p-3 text-xs ${
              varianceNum === 0
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-amber-300 bg-amber-50 text-amber-900"
            }`}
          >
            {varianceNum === 0 ? (
              <span className="font-semibold">Exact Match! Zero variance.</span>
            ) : varianceNum > 0 ? (
              <span>
                <strong>Cash Excess: +₹{varianceNum.toFixed(2)}</strong> — will be posted to GL 6200
                (Cash Over/Short) with audit log.
              </span>
            ) : (
              <span>
                <strong>Cash Short: ₹{varianceNum.toFixed(2)}</strong> — will be posted to GL 6200
                (Cash Over/Short) with audit log.
              </span>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setStep(1)}>
              ← Back
            </Button>
            <Button
              type="button"
              onClick={() => setStep(3)}
              className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
            >
              Review & Finalize →
            </Button>
          </DialogFooter>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="space-y-3">
          <div className="space-y-1.5 rounded-lg border border-border bg-[#F4F7FA] p-3 text-xs">
            <div className="flex justify-between">
              <span>Expected Cash</span>
              <MoneyDisplay amount={session.expectedClosingCash} />
            </div>
            <div className="flex justify-between font-semibold text-navy">
              <span>Physical Counted Cash</span>
              <MoneyDisplay amount={countedCash || "0.00"} />
            </div>
            <div className="flex justify-between border-t border-border pt-1.5 font-semibold">
              <span>Variance</span>
              <span className={varianceNum === 0 ? "text-emerald-700" : "text-amber-700"}>
                {varianceNum >= 0 ? `+₹${varianceNum.toFixed(2)}` : `-₹${Math.abs(varianceNum).toFixed(2)}`}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-navy">
              Closing Notes {varianceNum !== 0 ? "(Explain cash variance)" : "(Optional)"}
            </label>
            <Input
              value={closingNotes}
              onChange={(e) => setClosingNotes(e.target.value)}
              placeholder="Handover notes, loose coins, or discrepancy reason..."
            />
          </div>

          {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setStep(2)}>
              ← Back
            </Button>
            <Button type="submit" disabled={submitting} className="bg-[#172B4D] text-white hover:bg-[#10203b]">
              <Lock className="mr-1.5 h-4 w-4" />
              {submitting ? "Closing..." : "Confirm & Close Day"}
            </Button>
          </DialogFooter>
        </div>
      ) : null}
    </form>
  );
}

function OwnerTransactionForm({
  isRegisterOpen,
  onCancel,
  onSaved,
}: {
  isRegisterOpen: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [txType, setTxType] = React.useState<"OWNER_DRAWING" | "OWNER_CAPITAL">("OWNER_DRAWING");
  const [paymentChannel, setPaymentChannel] = React.useState<"CASH" | "UPI" | "BANK_TRANSFER">(
    isRegisterOpen ? "CASH" : "UPI",
  );
  const [amount, setAmount] = React.useState("");
  const [referenceNumber, setReferenceNumber] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const idempotencyRef = React.useRef<string>(crypto.randomUUID());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/cashbook/owner-transactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyRef.current,
        },
        body: JSON.stringify({
          txType,
          paymentChannel,
          amount: amount.trim(),
          referenceNumber: referenceNumber.trim() || null,
          notes: notes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to record owner transaction");
        setSubmitting(false);
        return;
      }
      toast({
        title: txType === "OWNER_DRAWING" ? "Owner drawing recorded" : "Owner capital recorded",
        description: `₹${json.data.amount} via ${json.data.paymentChannel} (GL Equity only)`,
      });
      onSaved();
    } catch {
      setErrorMsg("Network error");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-navy">
        Posts to Equity ({txType === "OWNER_DRAWING" ? "3100 Owner Drawings" : "3000 Owner Capital"})
        — never mixed with Operating Expenses (6300) or Net Operating Profit.
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Transaction Type *</label>
          <select
            value={txType}
            onChange={(e) => setTxType(e.target.value as "OWNER_DRAWING" | "OWNER_CAPITAL")}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-navy"
          >
            <option value="OWNER_DRAWING">Owner Drawing (Personal Withdrawal)</option>
            <option value="OWNER_CAPITAL">Owner Capital (Cash / Bank Deposit)</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Channel *</label>
          <select
            value={paymentChannel}
            onChange={(e) => setPaymentChannel(e.target.value as "CASH" | "UPI" | "BANK_TRANSFER")}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-navy"
          >
            <option value="CASH">Cash Drawer (Galla)</option>
            <option value="UPI">UPI / Bank</option>
            <option value="BANK_TRANSFER">Bank Transfer</option>
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Amount (INR) *</label>
          <Input
            type="number"
            step="0.01"
            min="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="2000.00"
            required
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Reference / Slip #</label>
          <Input
            value={referenceNumber}
            onChange={(e) => setReferenceNumber(e.target.value)}
            placeholder="Optional"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-navy">Notes</label>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g., Home household withdrawal"
        />
      </div>

      {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting} className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
          {submitting ? "Posting..." : "Record Entry"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CashbookConsole({
  initialRegister,
  initialEntries,
  initialSummary,
  initialOwnerTxs,
  initialTab,
  canCloseDay,
  canOwnerEquity,
  canWriteExpense,
}: {
  initialRegister: RegisterStateData;
  initialEntries: CashbookEntryRow[];
  initialSummary: CashbookSummaryData;
  initialOwnerTxs: OwnerTxRow[];
  initialTab: "ledger" | "owner";
  canCloseDay: boolean;
  canOwnerEquity: boolean;
  canWriteExpense: boolean;
}) {
  const { t } = useLocale();
  const [register, setRegister] = React.useState<RegisterStateData>(initialRegister);
  const [entries, setEntries] = React.useState<CashbookEntryRow[]>(initialEntries);
  const [summary, setSummary] = React.useState<CashbookSummaryData>(initialSummary);
  const [ownerTxs, setOwnerTxs] = React.useState<OwnerTxRow[]>(initialOwnerTxs);
  const [activeTab, setActiveTab] = React.useState<"ledger" | "owner">(initialTab);

  const [channelFilter, setChannelFilter] = React.useState("");
  const [directionFilter, setDirectionFilter] = React.useState("");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");

  const [openModal, setOpenModal] = React.useState(false);
  const [closeModal, setCloseModal] = React.useState(false);
  const [ownerModal, setOwnerModal] = React.useState(false);

  const refreshAll = React.useCallback(
    async (opts?: { channel?: string; direction?: string; from?: string; to?: string }) => {
      const params = new URLSearchParams({ pageSize: "100" });
      const ch = opts?.channel ?? channelFilter;
      const dir = opts?.direction ?? directionFilter;
      const fd = opts?.from ?? fromDate;
      const td = opts?.to ?? toDate;
      if (ch) params.set("channel", ch);
      if (dir) params.set("direction", dir);
      if (fd) params.set("fromDate", fd);
      if (td) params.set("toDate", td);

      const [regRes, cbRes, ownRes] = await Promise.all([
        fetch("/api/v1/cash-register/current"),
        fetch(`/api/v1/cashbook?${params.toString()}`),
        fetch("/api/v1/cashbook/owner-transactions"),
      ]);

      const [regJson, cbJson, ownJson] = await Promise.all([
        regRes.json(),
        cbRes.json(),
        ownRes.json(),
      ]);

      if (regRes.ok && regJson.ok) setRegister(regJson.data);
      if (cbRes.ok && cbJson.ok) {
        setEntries(cbJson.data.items);
        setSummary(cbJson.data.summary);
      }
      if (ownRes.ok && ownJson.ok) {
        setOwnerTxs(ownJson.data.items);
      }
    },
    [channelFilter, directionFilter, fromDate, toDate],
  );

  return (
    <div className="space-y-5">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
        <div className="flex items-center gap-2">
          {canWriteExpense ? (
            <Link
              href="/expenses"
              className="inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium text-navy hover:bg-[#F4F7FA]"
            >
              <Receipt className="h-4 w-4 text-[#16B8A6]" />
              {t.expenses.tabExpenses}
            </Link>
          ) : null}
          <Link
            href="/cashbook"
            className="inline-flex items-center gap-2 rounded-lg bg-[#16B8A6] px-3.5 py-1.5 text-sm font-semibold text-white shadow-xs"
          >
            <Wallet className="h-4 w-4" />
            {t.expenses.tabCashbook}
          </Link>
        </div>
        <div className="text-xs text-muted-foreground">
          GL Cash-in-Hand (1000):{" "}
          <span className="font-semibold text-navy">
            <MoneyDisplay amount={register.currentGlCashBalance} />
          </span>
        </div>
      </div>

      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy">{t.cashbook.title}</h1>
          <p className="text-sm text-muted-foreground">{t.cashbook.subtitle}</p>
        </div>
        {canOwnerEquity ? (
          <Button variant="outline" onClick={() => setOwnerModal(true)}>
            <PlusCircle className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
            {t.cashbook.recordOwnerTx}
          </Button>
        ) : null}
      </div>

      {/* Cash Register Status Card */}
      <Card className="border-border bg-[#172B4D] text-white shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge
                className={
                  register.isOpen
                    ? "bg-[#16B8A6] text-white hover:bg-[#16B8A6]"
                    : "bg-amber-400 text-navy hover:bg-amber-400"
                }
              >
                {register.isOpen ? t.cashbook.registerOpen : t.cashbook.registerClosed}
              </Badge>
              {register.openSession ? (
                <span className="text-xs text-slate-300">
                  Business Date: {register.openSession.businessDate} • Opened by{" "}
                  {register.openSession.openedByName}
                </span>
              ) : null}
            </div>
            <CardTitle className="text-lg text-white">
              {register.isOpen ? "Today's Cash Drawer (Galla)" : "Daily Cash Register Control"}
            </CardTitle>
          </div>
          <div>
            {!register.isOpen && canCloseDay ? (
              <Button
                onClick={() => setOpenModal(true)}
                className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
              >
                <LockOpen className="mr-1.5 h-4 w-4" />
                {t.cashbook.openRegister}
              </Button>
            ) : null}
            {register.isOpen && canCloseDay ? (
              <Button
                onClick={() => setCloseModal(true)}
                className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
              >
                <Lock className="mr-1.5 h-4 w-4" />
                {t.cashbook.closeDay}
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          {register.openSession ? (
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg bg-white/10 p-3">
                <p className="text-xs text-slate-300">{t.cashbook.openingCash}</p>
                <p className="mt-1 text-xl font-bold">
                  <MoneyDisplay amount={register.openSession.openingCash} />
                </p>
              </div>
              <div className="rounded-lg bg-white/10 p-3">
                <p className="text-xs text-slate-300">{t.cashbook.cashIn}</p>
                <p className="mt-1 text-xl font-bold text-emerald-300">
                  +<MoneyDisplay amount={register.openSession.cashIn} />
                </p>
              </div>
              <div className="rounded-lg bg-white/10 p-3">
                <p className="text-xs text-slate-300">{t.cashbook.cashOut}</p>
                <p className="mt-1 text-xl font-bold text-rose-300">
                  −<MoneyDisplay amount={register.openSession.cashOut} />
                </p>
              </div>
              <div className="rounded-lg border border-[#16B8A6]/60 bg-[#16B8A6]/20 p-3">
                <p className="text-xs text-teal-100">{t.cashbook.expectedCash}</p>
                <p className="mt-1 text-xl font-bold text-white">
                  <MoneyDisplay amount={register.openSession.expectedClosingCash} />
                </p>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white/10 p-3 text-xs text-slate-200">
              <span>
                Suggested Opening Float:{" "}
                <strong className="text-white">
                  <MoneyDisplay amount={register.suggestedOpeningCash} />
                </strong>
              </span>
              {register.lastClosedSession ? (
                <span>
                  Last Closed ({register.lastClosedSession.businessDate}): Counted{" "}
                  <MoneyDisplay amount={register.lastClosedSession.countedClosingCash} /> (Variance{" "}
                  <MoneyDisplay amount={register.lastClosedSession.varianceAmount} />)
                </span>
              ) : null}
            </div>
          )}
          {register.heldBillsCount > 0 ? (
            <div className="mt-3 flex items-center gap-2 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {register.heldBillsCount} held bill(s) open. {t.cashbook.heldBillsWarning}
              </span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Tabs: Cashbook Ledger vs Owner Capital & Drawings */}
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("ledger")}
          className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition-colors ${
            activeTab === "ledger"
              ? "bg-[#172B4D] text-white"
              : "text-navy hover:bg-white"
          }`}
        >
          {t.cashbook.tabLedger}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("owner")}
          className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition-colors ${
            activeTab === "owner"
              ? "bg-[#172B4D] text-white"
              : "text-navy hover:bg-white"
          }`}
        >
          {t.cashbook.tabOwnerEquity}
        </button>
      </div>

      {activeTab === "ledger" ? (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <Card className="border-border bg-white">
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Filtered Total Inflow</p>
                <p className="mt-1 text-xl font-bold text-emerald-700">
                  <MoneyDisplay amount={summary.totalIn} />
                </p>
              </CardContent>
            </Card>
            <Card className="border-border bg-white">
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Filtered Total Outflow</p>
                <p className="mt-1 text-xl font-bold text-red-600">
                  <MoneyDisplay amount={summary.totalOut} />
                </p>
              </CardContent>
            </Card>
            <Card className="border-border bg-white">
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Filtered Net Cash Flow</p>
                <p className="mt-1 text-xl font-bold text-navy">
                  <MoneyDisplay amount={summary.netFlow} />
                </p>
              </CardContent>
            </Card>
          </div>

          <Card className="border-border bg-white">
            <CardContent className="grid gap-3 p-4 sm:grid-cols-4">
              <select
                value={channelFilter}
                onChange={(e) => {
                  const v = e.target.value;
                  setChannelFilter(v);
                  void refreshAll({ channel: v });
                }}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
              >
                <option value="">All Channels</option>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="CARD">Card</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
              </select>
              <select
                value={directionFilter}
                onChange={(e) => {
                  const v = e.target.value;
                  setDirectionFilter(v);
                  void refreshAll({ direction: v });
                }}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
              >
                <option value="">In & Out</option>
                <option value="IN">Money In (Receipts)</option>
                <option value="OUT">Money Out (Payments)</option>
              </select>
              <Input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  const v = e.target.value;
                  setFromDate(v);
                  void refreshAll({ from: v });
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
                  void refreshAll({ to: v });
                }}
                aria-label="To Date"
                className="h-9 text-xs"
              />
            </CardContent>
          </Card>

          <Card className="border-border bg-white">
            <CardContent className="p-0">
              {entries.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    icon={Wallet}
                    title="No cashbook entries yet"
                    description="Cash & UPI transactions from POS, Udhaar, Suppliers, Expenses, and Owner Equity appear here."
                  />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="bg-[#F4F7FA]">
                      <TableHead>Timestamp</TableHead>
                      <TableHead>Channel</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Notes</TableHead>
                      <TableHead>By</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entries.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(entry.entryDate).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs text-navy">
                            {entry.paymentChannel}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-navy">
                            {entry.direction === "IN" ? (
                              <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <ArrowUpRight className="h-3.5 w-3.5 text-red-600" />
                            )}
                            {entry.entryType}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-sm truncate text-xs text-muted-foreground">
                          {entry.notes || entry.referenceType || "—"}
                        </TableCell>
                        <TableCell className="text-xs text-navy">{entry.actorName}</TableCell>
                        <TableCell
                          className={`text-right font-semibold ${
                            entry.direction === "IN" ? "text-emerald-700" : "text-red-600"
                          }`}
                        >
                          {entry.direction === "IN" ? "+" : "−"}
                          <MoneyDisplay amount={entry.amount} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs font-medium text-navy">
            <span>{t.cashbook.ownerEquityBanner}</span>
            {canOwnerEquity ? (
              <Button
                size="sm"
                onClick={() => setOwnerModal(true)}
                className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
              >
                <PlusCircle className="mr-1.5 h-3.5 w-3.5" />
                {t.cashbook.recordOwnerTx}
              </Button>
            ) : null}
          </div>

          <Card className="border-border bg-white">
            <CardContent className="p-0">
              {ownerTxs.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    icon={Wallet}
                    title="No owner capital or drawing entries yet"
                    description="Record personal owner cash withdrawals or capital deposits cleanly outside operating profit."
                  />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="bg-[#F4F7FA]">
                      <TableHead>Date</TableHead>
                      <TableHead>Equity Type</TableHead>
                      <TableHead>Channel</TableHead>
                      <TableHead>Notes / Ref</TableHead>
                      <TableHead>Recorded By</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ownerTxs.map((tx) => (
                      <TableRow key={tx.id}>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(tx.txDate).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={
                              tx.txType === "OWNER_CAPITAL"
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : "border-amber-200 bg-amber-50 text-amber-800"
                            }
                          >
                            {tx.txType === "OWNER_CAPITAL"
                              ? "Capital Introduced (3000)"
                              : "Owner Drawing (3100)"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs text-navy">
                            {tx.paymentChannel}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {tx.notes || tx.referenceNumber || "—"}
                        </TableCell>
                        <TableCell className="text-xs text-navy">{tx.actorName}</TableCell>
                        <TableCell className="text-right font-semibold text-navy">
                          <MoneyDisplay amount={tx.amount} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Open Register Modal */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-navy">{t.cashbook.openRegister}</DialogTitle>
            <DialogDescription>
              Start today&apos;s cash register session with opening drawer float.
            </DialogDescription>
          </DialogHeader>
          {openModal ? (
            <OpenRegisterForm
              defaultOpeningCash={register.suggestedOpeningCash}
              defaultDate={register.todayIso}
              onCancel={() => setOpenModal(false)}
              onOpened={() => {
                setOpenModal(false);
                void refreshAll();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* 3-Step Day Close Modal */}
      <Dialog open={closeModal} onOpenChange={setCloseModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-navy">{t.cashbook.closeDay}</DialogTitle>
            <DialogDescription>
              Count physical cash drawer, reconcile expected balance, and lock today&apos;s session.
            </DialogDescription>
          </DialogHeader>
          {closeModal && register.openSession ? (
            <CloseDayWizard
              session={register.openSession}
              heldBillsCount={register.heldBillsCount}
              onCancel={() => setCloseModal(false)}
              onClosed={() => {
                setCloseModal(false);
                void refreshAll();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Owner Capital / Drawings Modal */}
      <Dialog open={ownerModal} onOpenChange={setOwnerModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-navy">{t.cashbook.recordOwnerTx}</DialogTitle>
            <DialogDescription>
              Tracks owner equity movements independently of operating expenses.
            </DialogDescription>
          </DialogHeader>
          {ownerModal ? (
            <OwnerTransactionForm
              isRegisterOpen={register.isOpen}
              onCancel={() => setOwnerModal(false)}
              onSaved={() => {
                setOwnerModal(false);
                void refreshAll();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
