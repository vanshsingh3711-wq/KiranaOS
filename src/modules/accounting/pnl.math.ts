import { KiranaDecimal, roundMoney, type DecimalInput } from "@/shared/decimal/money";
import { validationError } from "@/shared/errors/domain-error";

export type PnlPreset = "today" | "this_week" | "this_month" | "last_month" | "fy_ytd" | "custom";

export interface PnlDateRange {
  fromDate: string; // YYYY-MM-DD in store timezone
  toDate: string;
  startUtc: Date;
  endUtc: Date;
}

export interface ResolvedPnlWindows {
  preset: PnlPreset;
  current: PnlDateRange;
  previous: PnlDateRange;
}

function formatDateInTimezone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function parseIsoDayParts(iso: string): { year: number; month: number; day: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    throw validationError(`Invalid date format "${iso}". Expected YYYY-MM-DD.`);
  }
  const [y, m, d] = iso.split("-").map(Number);
  return { year: y!, month: m!, day: d! };
}

function formatParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDaysIso(iso: string, deltaDays: number): string {
  const { year, month, day } = parseIsoDayParts(iso);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function diffDaysInclusive(fromIso: string, toIso: string): number {
  const a = parseIsoDayParts(fromIso);
  const b = parseIsoDayParts(toIso);
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.floor((msB - msA) / 86_400_000) + 1;
}

function buildRangeBounds(fromDate: string, toDate: string): PnlDateRange {
  if (fromDate > toDate) {
    throw validationError(`fromDate (${fromDate}) cannot be after toDate (${toDate})`);
  }
  // Indian Standard Time (+05:30) fixed offset; covers 100% of India kirana stores cleanly
  return {
    fromDate,
    toDate,
    startUtc: new Date(`${fromDate}T00:00:00.000+05:30`),
    endUtc: new Date(`${toDate}T23:59:59.999+05:30`),
  };
}

/**
 * Resolves P&L current & comparison period date windows in store timezone (default Asia/Kolkata).
 */
export function resolvePnlDateWindows(params: {
  preset?: string;
  fromDate?: string;
  toDate?: string;
  now?: Date;
  timeZone?: string;
}): ResolvedPnlWindows {
  const tz = params.timeZone || "Asia/Kolkata";
  const todayIso = formatDateInTimezone(params.now ?? new Date(), tz);
  const todayParts = parseIsoDayParts(todayIso);

  let preset: PnlPreset = "this_month";
  let fromDate: string;
  let toDate: string;

  if (params.fromDate && params.toDate) {
    preset = "custom";
    fromDate = params.fromDate.trim();
    toDate = params.toDate.trim();
  } else if (params.preset === "today") {
    preset = "today";
    fromDate = todayIso;
    toDate = todayIso;
  } else if (params.preset === "this_week") {
    preset = "this_week";
    const utcDow = new Date(
      Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day),
    ).getUTCDay();
    const mondayOffset = utcDow === 0 ? 6 : utcDow - 1;
    fromDate = addDaysIso(todayIso, -mondayOffset);
    toDate = todayIso;
  } else if (params.preset === "last_month") {
    preset = "last_month";
    const prevMonthEnd = new Date(Date.UTC(todayParts.year, todayParts.month - 1, 0));
    fromDate = formatParts(prevMonthEnd.getUTCFullYear(), prevMonthEnd.getUTCMonth() + 1, 1);
    toDate = formatParts(
      prevMonthEnd.getUTCFullYear(),
      prevMonthEnd.getUTCMonth() + 1,
      prevMonthEnd.getUTCDate(),
    );
  } else if (params.preset === "fy_ytd") {
    preset = "fy_ytd";
    const fyStartYear = todayParts.month >= 4 ? todayParts.year : todayParts.year - 1;
    fromDate = formatParts(fyStartYear, 4, 1);
    toDate = todayIso;
  } else {
    preset = "this_month";
    fromDate = formatParts(todayParts.year, todayParts.month, 1);
    toDate = todayIso;
  }

  const current = buildRangeBounds(fromDate, toDate);
  const spanDays = diffDaysInclusive(current.fromDate, current.toDate);
  const prevTo = addDaysIso(current.fromDate, -1);
  const prevFrom = addDaysIso(prevTo, -(spanDays - 1));
  const previous = buildRangeBounds(prevFrom, prevTo);

  return { preset, current, previous };
}

export function computeMarginPct(profit: DecimalInput, netRevenue: DecimalInput): string {
  const rev = roundMoney(netRevenue);
  if (!rev.greaterThan(0)) {
    return "0.00";
  }
  const prof = new KiranaDecimal(profit);
  return prof.div(rev).times(100).toDecimalPlaces(2).toFixed(2);
}

export function computePeriodDelta(
  currentValue: DecimalInput,
  previousValue: DecimalInput,
): {
  deltaAmount: string;
  deltaPct: string | null;
} {
  const curr = roundMoney(currentValue);
  const prev = roundMoney(previousValue);
  const diff = roundMoney(curr.minus(prev));

  if (prev.isZero()) {
    return {
      deltaAmount: diff.toFixed(2),
      deltaPct: null,
    };
  }

  const pct = diff.div(prev.abs()).times(100).toDecimalPlaces(2).toFixed(2);
  return {
    deltaAmount: diff.toFixed(2),
    deltaPct: pct,
  };
}
