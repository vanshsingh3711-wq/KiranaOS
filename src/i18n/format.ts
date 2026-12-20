import { DEFAULT_TIMEZONE, type Locale } from "@/i18n/types";
import { roundMoney, type DecimalInput } from "@/shared/decimal/money";

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(value: DecimalInput): string {
  const rounded = roundMoney(value);
  const numeric = Number(rounded.toFixed(2));
  if (!Number.isFinite(numeric)) {
    throw new Error(`Invalid INR amount: ${String(value)}`);
  }
  return inrFormatter.format(numeric);
}

export function formatIndianNumber(value: DecimalInput, decimals = 2): string {
  const num = Number(value.toString());
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value: ${String(value)}`);
  }
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
}

const intlLocaleMap: Record<Locale, string> = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
};

export function formatStoreDate(
  date: Date | string,
  locale: Locale = "en",
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const parsed = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat(intlLocaleMap[locale], {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(parsed);
}

export function formatStoreDateTime(
  date: Date | string,
  locale: Locale = "en",
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const parsed = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat(intlLocaleMap[locale], {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(parsed);
}

/**
 * Converts a YYYY-MM-DD calendar date in Asia/Kolkata (UTC+05:30)
 * into inclusive UTC start and end timestamps.
 */
export function getISTDayRangeUtc(dateYmd: string): { startUtc: Date; endUtc: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
    throw new Error(`Expected YYYY-MM-DD date string, received: ${dateYmd}`);
  }
  const startUtc = new Date(`${dateYmd}T00:00:00.000+05:30`);
  const endUtc = new Date(`${dateYmd}T23:59:59.999+05:30`);
  if (Number.isNaN(startUtc.getTime()) || Number.isNaN(endUtc.getTime())) {
    throw new Error(`Invalid calendar date: ${dateYmd}`);
  }
  return { startUtc, endUtc };
}
