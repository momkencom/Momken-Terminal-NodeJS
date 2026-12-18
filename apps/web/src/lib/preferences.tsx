"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";

export type Locale = "ar" | "en";

export const LOCALE_STORAGE_KEY = "momken-locale";
export const THEME_STORAGE_KEY = "momken-theme";
const LOCALE_EVENT = "momken-locale-change";

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return "ar";
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return raw === "en" || raw === "ar" ? raw : "ar";
  } catch {
    return "ar";
  }
}

function subscribeLocale(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === LOCALE_STORAGE_KEY) {
      callback();
    }
  };
  const onCustom = () => callback();
  window.addEventListener("storage", onStorage);
  window.addEventListener(LOCALE_EVENT, onCustom);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(LOCALE_EVENT, onCustom);
  };
}

function getClientLocale(): Locale {
  return readStoredLocale();
}

function getServerLocale(): Locale {
  return "ar";
}

export function writeStoredLocale(next: Locale): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // Ignore storage quota / privacy mode failures
  }
  window.dispatchEvent(new CustomEvent(LOCALE_EVENT, { detail: next }));
}

type PreferencesContextValue = {
  locale: Locale;
  isRTL: boolean;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
};

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const locale = useSyncExternalStore(
    subscribeLocale,
    getClientLocale,
    getServerLocale,
  );

  const setLocale = useCallback((next: Locale) => {
    writeStoredLocale(next);
  }, []);

  const toggleLocale = useCallback(() => {
    writeStoredLocale(locale === "ar" ? "en" : "ar");
  }, [locale]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
  }, [locale]);

  return (
    <PreferencesContext.Provider
      value={{
        locale,
        isRTL: locale === "ar",
        setLocale,
        toggleLocale,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function useLocale(): PreferencesContextValue {
  const context = useContext(PreferencesContext);
  if (!context) {
    return {
      locale: "ar",
      isRTL: true,
      setLocale: writeStoredLocale,
      toggleLocale: () => writeStoredLocale(readStoredLocale() === "ar" ? "en" : "ar"),
    };
  }
  return context;
}
