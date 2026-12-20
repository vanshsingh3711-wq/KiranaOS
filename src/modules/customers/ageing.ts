import {
  formatFixedMoney,
  KiranaDecimal,
  roundMoney,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";

export interface ReceivableDebitItem {
  id: string;
  amount: DecimalInput;
  entryDate: Date;
  dueDate?: Date | null;
}

export interface AgeingBucketsResult {
  currentBalance: string;
  notYetDue: string;
  overdueTotal: string;
  bucket0to7: string;
  bucket8to30: string;
  bucket31to60: string;
  bucketOver60: string;
  oldestDueDate: string | null;
  isOverdue: boolean;
}

function toStoreIsoDate(date: Date, timeZone = "Asia/Kolkata"): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function addDaysToIso(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function diffCalendarDays(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00.000Z`).getTime();
  const b = new Date(`${toIso}T00:00:00.000Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/**
 * Computes FIFO overdue ageing buckets against open receivable debit entries
 * after consuming cumulative repayments, returns, and voids from oldest debits first.
 */
export function computeFifoCustomerAgeing(params: {
  currentBalance: DecimalInput;
  totalCredits: DecimalInput;
  debitItemsChronological: ReadonlyArray<ReceivableDebitItem>;
  defaultPaymentTermsDays: number;
  timeZone?: string;
  now?: Date;
}): AgeingBucketsResult {
  const timeZone = params.timeZone ?? "Asia/Kolkata";
  const now = params.now ?? new Date();
  const todayIso = toStoreIsoDate(now, timeZone);

  const curBal = roundMoney(params.currentBalance);
  if (curBal.lessThanOrEqualTo(0)) {
    return {
      currentBalance: formatFixedMoney(curBal),
      notYetDue: "0.00",
      overdueTotal: "0.00",
      bucket0to7: "0.00",
      bucket8to30: "0.00",
      bucket31to60: "0.00",
      bucketOver60: "0.00",
      oldestDueDate: null,
      isOverdue: false,
    };
  }

  let creditsRemaining = roundMoney(params.totalCredits);
  let notYetDue = new KiranaDecimal(0);
  let overdueTotal = new KiranaDecimal(0);
  let bucket0to7 = new KiranaDecimal(0);
  let bucket8to30 = new KiranaDecimal(0);
  let bucket31to60 = new KiranaDecimal(0);
  let bucketOver60 = new KiranaDecimal(0);
  let oldestDueDate: string | null = null;

  for (const item of params.debitItemsChronological) {
    let amt = roundMoney(item.amount);
    if (!amt.greaterThan(0)) continue;

    if (creditsRemaining.greaterThan(0)) {
      if (creditsRemaining.greaterThanOrEqualTo(amt)) {
        creditsRemaining = roundMoney(creditsRemaining.minus(amt));
        continue;
      } else {
        amt = roundMoney(amt.minus(creditsRemaining));
        creditsRemaining = roundMoney(0);
      }
    }

    const dueIso = item.dueDate
      ? item.dueDate.toISOString().slice(0, 10)
      : addDaysToIso(toStoreIsoDate(item.entryDate, timeZone), params.defaultPaymentTermsDays);

    if (!oldestDueDate || dueIso < oldestDueDate) {
      oldestDueDate = dueIso;
    }

    const daysPastDue = diffCalendarDays(dueIso, todayIso);
    if (daysPastDue < 0) {
      notYetDue = roundMoney(notYetDue.plus(amt));
    } else if (daysPastDue <= 7) {
      bucket0to7 = roundMoney(bucket0to7.plus(amt));
      if (daysPastDue > 0) {
        overdueTotal = roundMoney(overdueTotal.plus(amt));
      }
    } else if (daysPastDue <= 30) {
      bucket8to30 = roundMoney(bucket8to30.plus(amt));
      overdueTotal = roundMoney(overdueTotal.plus(amt));
    } else if (daysPastDue <= 60) {
      bucket31to60 = roundMoney(bucket31to60.plus(amt));
      overdueTotal = roundMoney(overdueTotal.plus(amt));
    } else {
      bucketOver60 = roundMoney(bucketOver60.plus(amt));
      overdueTotal = roundMoney(overdueTotal.plus(amt));
    }
  }

  return {
    currentBalance: formatFixedMoney(curBal),
    notYetDue: formatFixedMoney(notYetDue),
    overdueTotal: formatFixedMoney(overdueTotal),
    bucket0to7: formatFixedMoney(bucket0to7),
    bucket8to30: formatFixedMoney(bucket8to30),
    bucket31to60: formatFixedMoney(bucket31to60),
    bucketOver60: formatFixedMoney(bucketOver60),
    oldestDueDate,
    isOverdue: toDecimal(overdueTotal).greaterThan(0),
  };
}

export { escapeCsvCell } from "@/modules/reports/csv-exporter";

export function buildCustomerUdhaarReminderText(params: {
  storeName: string;
  customerName: string;
  balanceAmount: string;
  overdueAmount: string;
}): string {
  const lines = [
    `Namaste ${params.customerName},`,
    `Gentle reminder from ${params.storeName}: your current Udhaar balance is ₹${params.balanceAmount}.`,
  ];
  if (Number(params.overdueAmount) > 0) {
    lines.push(`Overdue amount: ₹${params.overdueAmount}.`);
  }
  lines.push("Kindly clear the due at your convenience. Thank you!");
  return lines.join("\n");
}
