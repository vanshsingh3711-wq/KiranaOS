"use client";

import * as React from "react";
import { getMessages, type TranslationCatalog } from "@/i18n";
import { DEFAULT_LOCALE, isSupportedLocale, type Locale } from "@/i18n/types";

const STORAGE_KEY = "kiranaos.locale";
const LOCALE_EVENT = "kiranaos:locale-change";

interface LocaleContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: TranslationCatalog;
}

const LocaleContext = React.createContext<LocaleContextValue | null>(null);

function subscribeLocale(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(LOCALE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(LOCALE_EVENT, onStoreChange);
  };
}

function readStoredLocale(fallback: Locale): Locale {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isSupportedLocale(saved) ? saved : fallback;
  } catch {
    return fallback;
  }
}

export function LocaleProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: Locale;
  children: React.ReactNode;
}) {
  const locale = React.useSyncExternalStore(
    subscribeLocale,
    () => readStoredLocale(initialLocale),
    () => initialLocale,
  );

  React.useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = React.useCallback((next: Locale) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      window.dispatchEvent(new Event(LOCALE_EVENT));
    } catch {
      // Ignore storage access errors in restricted browsers.
    }
  }, []);

  const value = React.useMemo<LocaleContextValue>(
    () => ({
      locale,
      setLocale,
      t: getMessages(locale),
    }),
    [locale, setLocale],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const ctx = React.useContext(LocaleContext);
  if (!ctx) {
    throw new Error("useLocale must be used inside LocaleProvider");
  }
  return ctx;
}
