import en from "@/i18n/messages/en.json";
import hi from "@/i18n/messages/hi.json";
import mr from "@/i18n/messages/mr.json";
import { DEFAULT_LOCALE, type Locale } from "@/i18n/types";
import type { ErrorCode } from "@/shared/errors/domain-error";

export type TranslationCatalog = typeof en;

const catalogs: Record<Locale, TranslationCatalog> = {
  en,
  hi,
  mr,
};

export function getMessages(locale: Locale = DEFAULT_LOCALE): TranslationCatalog {
  return catalogs[locale];
}

export function translateErrorCode(code: ErrorCode, locale: Locale = DEFAULT_LOCALE): string {
  const catalog = getMessages(locale);
  return catalog.errors[code] ?? catalogs.en.errors[code];
}
