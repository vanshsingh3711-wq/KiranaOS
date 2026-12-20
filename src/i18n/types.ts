export type Locale = "en" | "hi" | "mr";

export const SUPPORTED_LOCALES: ReadonlyArray<{ code: Locale; label: string; shortLabel: string }> = [
  { code: "en", label: "English", shortLabel: "EN" },
  { code: "hi", label: "हिन्दी", shortLabel: "हिं" },
  { code: "mr", label: "मराठी", shortLabel: "मर" },
];

export const DEFAULT_LOCALE: Locale = "en";
export const DEFAULT_TIMEZONE = "Asia/Kolkata";

export function isSupportedLocale(value: string | null | undefined): value is Locale {
  return value === "en" || value === "hi" || value === "mr";
}
