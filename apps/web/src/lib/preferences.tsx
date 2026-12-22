"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  DEFAULT_USER_PREFERENCES,
  DENSITY_STORAGE_KEY,
  LOCALE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  hasAnyStoredPreference,
  normalizeDensity,
  normalizeLocale,
  normalizeTheme,
  readStoredPreferencesSnapshot,
  reconcileServerPreferences,
  writeStoredPreferencesSnapshot,
  type DensityPreference,
  type Locale,
  type StorageLike,
  type ThemePreference,
  type UserPreferences,
} from "./preferences-sync";

export {
  LOCALE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  DENSITY_STORAGE_KEY,
  type Locale,
  type ThemePreference,
  type DensityPreference,
  type UserPreferences,
};

export type PreferenceSyncStatus = "local" | "syncing" | "synced" | "error";

const PREFS_EVENT = "momken-preferences-change";

function getLocalStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getSessionStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return "ar";
  return readStoredPreferencesSnapshot(getLocalStorage(), getSessionStorage()).locale;
}

function readStoredDensity(): DensityPreference {
  if (typeof window === "undefined") return "comfortable";
  return readStoredPreferencesSnapshot(getLocalStorage(), getSessionStorage()).density;
}

function subscribePrefs(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === LOCALE_STORAGE_KEY ||
      event.key === DENSITY_STORAGE_KEY ||
      event.key === THEME_STORAGE_KEY
    ) {
      callback();
    }
  };
  const onCustom = () => callback();
  window.addEventListener("storage", onStorage);
  window.addEventListener(PREFS_EVENT, onCustom);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(PREFS_EVENT, onCustom);
  };
}

function getServerLocale(): Locale {
  return DEFAULT_USER_PREFERENCES.locale;
}

function getServerDensity(): DensityPreference {
  return DEFAULT_USER_PREFERENCES.density;
}

function emitPrefsChanged(detail?: Partial<UserPreferences>): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PREFS_EVENT, { detail }));
}

export function writeStoredLocale(next: Locale): void {
  if (typeof window === "undefined") return;
  writeStoredPreferencesSnapshot({ locale: next }, getLocalStorage(), getSessionStorage());
  emitPrefsChanged({ locale: next });
}

export function writeStoredDensity(next: DensityPreference): void {
  if (typeof window === "undefined") return;
  writeStoredPreferencesSnapshot({ density: next }, getLocalStorage(), getSessionStorage());
  emitPrefsChanged({ density: next });
}

export function writeStoredThemeMirror(next: ThemePreference): void {
  if (typeof window === "undefined") return;
  writeStoredPreferencesSnapshot({ theme: next }, getLocalStorage(), getSessionStorage());
}

function isPublicUnauthenticatedPath(): boolean {
  if (typeof window === "undefined") return false;
  const path = window.location.pathname;
  return (
    path === "/login" ||
    path === "/register" ||
    path === "/setup" ||
    path === "/marketing" ||
    path.startsWith("/marketing/")
  );
}

async function putPreferencesToApi(
  patch: Partial<Pick<UserPreferences, "locale" | "theme" | "density">>,
): Promise<UserPreferences | null> {
  if (isPublicUnauthenticatedPath()) {
    return null;
  }
  try {
    const response = await fetch("/api/v1/settings/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (response.status === 401 || response.status === 403) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return (await response.json()) as UserPreferences;
  } catch (error) {
    throw error;
  }
}

type PreferencesContextValue = {
  locale: Locale;
  isRTL: boolean;
  density: DensityPreference;
  syncStatus: PreferenceSyncStatus;
  lastSyncedAt: string;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  setDensity: (next: DensityPreference) => void;
  persistThemeToServer: (theme: ThemePreference) => void;
  hydrateFromAccount: (
    serverPrefs?: Partial<UserPreferences> | null,
    options?: {
      currentTheme?: string;
      applyTheme?: (theme: ThemePreference) => void;
    },
  ) => Promise<void>;
  syncNow: (currentTheme?: string) => Promise<boolean>;
  shouldSkipThemeEffectOnce: () => boolean;
};

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const locale = useSyncExternalStore(subscribePrefs, readStoredLocale, getServerLocale);
  const density = useSyncExternalStore(subscribePrefs, readStoredDensity, getServerDensity);
  const [syncStatus, setSyncStatus] = useState<PreferenceSyncStatus>("local");
  const [lastSyncedAt, setLastSyncedAt] = useState<string>("");

  const userInteractedRef = useRef(false);
  const skipNextThemeEffectRef = useRef(false);

  const pushPatch = useCallback(
    async (patch: Partial<Pick<UserPreferences, "locale" | "theme" | "density">>) => {
      setSyncStatus("syncing");
      try {
        const saved = await putPreferencesToApi(patch);
        if (!saved) {
          setSyncStatus("local");
          return null;
        }
        writeStoredPreferencesSnapshot(saved, getLocalStorage(), getSessionStorage());
        setLastSyncedAt(saved.updated_at || new Date().toISOString());
        setSyncStatus("synced");
        return saved;
      } catch {
        setSyncStatus("error");
        return null;
      }
    },
    [],
  );

  const setLocale = useCallback(
    (next: Locale) => {
      userInteractedRef.current = true;
      writeStoredLocale(next);
      void pushPatch({ locale: next });
    },
    [pushPatch],
  );

  const toggleLocale = useCallback(() => {
    setLocale(locale === "ar" ? "en" : "ar");
  }, [locale, setLocale]);

  const setDensity = useCallback(
    (next: DensityPreference) => {
      userInteractedRef.current = true;
      writeStoredDensity(next);
      void pushPatch({ density: next });
    },
    [pushPatch],
  );

  const persistThemeToServer = useCallback(
    (theme: ThemePreference) => {
      userInteractedRef.current = true;
      writeStoredThemeMirror(theme);
      void pushPatch({ theme });
    },
    [pushPatch],
  );

  const shouldSkipThemeEffectOnce = useCallback(() => {
    if (skipNextThemeEffectRef.current) {
      skipNextThemeEffectRef.current = false;
      return true;
    }
    return false;
  }, []);

  const hydrateFromAccount = useCallback(
    async (
      serverPrefs?: Partial<UserPreferences> | null,
      options?: {
        currentTheme?: string;
        applyTheme?: (theme: ThemePreference) => void;
      },
    ) => {
      if (userInteractedRef.current) {
        return;
      }

      const local = readStoredPreferencesSnapshot(getLocalStorage(), getSessionStorage());
      const server: UserPreferences = {
        locale: normalizeLocale(serverPrefs?.locale) ?? DEFAULT_USER_PREFERENCES.locale,
        theme: normalizeTheme(serverPrefs?.theme) ?? DEFAULT_USER_PREFERENCES.theme,
        density: normalizeDensity(serverPrefs?.density) ?? DEFAULT_USER_PREFERENCES.density,
        updated_at: typeof serverPrefs?.updated_at === "string" ? serverPrefs.updated_at : "",
      };

      const { resolved, shouldPushToServer } = reconcileServerPreferences({
        local,
        server,
        hasLocalExplicitValues: hasAnyStoredPreference(getLocalStorage(), getSessionStorage()),
      });

      if (shouldPushToServer) {
        await pushPatch({
          locale: resolved.locale,
          theme: resolved.theme,
          density: resolved.density,
        });
        return;
      }

      writeStoredPreferencesSnapshot(resolved, getLocalStorage(), getSessionStorage());
      emitPrefsChanged(resolved);

      if (options?.applyTheme) {
        const currentApplied = normalizeTheme(options.currentTheme) ?? local.theme;
        if (currentApplied !== resolved.theme) {
          skipNextThemeEffectRef.current = true;
          options.applyTheme(resolved.theme);
        }
      }

      if (resolved.updated_at) {
        setLastSyncedAt(resolved.updated_at);
        setSyncStatus("synced");
      }
    },
    [pushPatch],
  );

  const syncNow = useCallback(
    async (currentTheme?: string) => {
      const local = readStoredPreferencesSnapshot(getLocalStorage(), getSessionStorage());
      const theme = normalizeTheme(currentTheme) ?? local.theme;
      const saved = await pushPatch({
        locale: local.locale,
        theme,
        density: local.density,
      });
      return saved !== null;
    },
    [pushPatch],
  );

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.dataset.density = density;
  }, [locale, density]);

  return (
    <PreferencesContext.Provider
      value={{
        locale,
        isRTL: locale === "ar",
        density,
        syncStatus,
        lastSyncedAt,
        setLocale,
        toggleLocale,
        setDensity,
        persistThemeToServer,
        hydrateFromAccount,
        syncNow,
        shouldSkipThemeEffectOnce,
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
      density: "comfortable",
      syncStatus: "local",
      lastSyncedAt: "",
      setLocale: writeStoredLocale,
      toggleLocale: () => writeStoredLocale(readStoredLocale() === "ar" ? "en" : "ar"),
      setDensity: writeStoredDensity,
      persistThemeToServer: writeStoredThemeMirror,
      hydrateFromAccount: async () => {},
      syncNow: async () => false,
      shouldSkipThemeEffectOnce: () => false,
    };
  }
  return context;
}
