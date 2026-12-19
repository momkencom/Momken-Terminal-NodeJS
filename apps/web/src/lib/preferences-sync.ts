export type Locale = "ar" | "en";
export type ThemePreference = "light" | "dark" | "system";
export type DensityPreference = "comfortable" | "compact";

export interface UserPreferences {
  locale: Locale;
  theme: ThemePreference;
  density: DensityPreference;
  updated_at?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const LOCALE_STORAGE_KEY = "momken-locale";
export const THEME_STORAGE_KEY = "momken-theme";
export const DENSITY_STORAGE_KEY = "momken-density";
export const SESSION_PREFS_KEY = "momken-preferences-session";

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  locale: "ar",
  theme: "system",
  density: "comfortable",
  updated_at: "",
};

export function normalizeLocale(value: unknown): Locale | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "ar" || trimmed === "en" ? trimmed : null;
}

export function normalizeTheme(value: unknown): ThemePreference | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "light" || trimmed === "dark" || trimmed === "system" ? trimmed : null;
}

export function normalizeDensity(value: unknown): DensityPreference | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "comfortable" || trimmed === "compact" ? trimmed : null;
}

export function readStoredValue(
  key: string,
  primary?: StorageLike | null,
  secondary?: StorageLike | null,
): string | null {
  for (const store of [primary, secondary]) {
    if (!store) continue;
    try {
      const value = store.getItem(key);
      if (typeof value === "string" && value.length > 0) {
        return value;
      }
    } catch {
      // Ignore storage access errors (privacy mode / restricted sandbox)
    }
  }
  return null;
}

export function writeStoredValue(
  key: string,
  value: string,
  primary?: StorageLike | null,
  secondary?: StorageLike | null,
): void {
  for (const store of [primary, secondary]) {
    if (!store) continue;
    try {
      store.setItem(key, value);
    } catch {
      // Ignore quota / privacy mode errors
    }
  }
}

export function readStoredPreferencesSnapshot(
  local?: StorageLike | null,
  session?: StorageLike | null,
): UserPreferences {
  const rawLocale = readStoredValue(LOCALE_STORAGE_KEY, local, session);
  const rawTheme = readStoredValue(THEME_STORAGE_KEY, local, session);
  const rawDensity = readStoredValue(DENSITY_STORAGE_KEY, local, session);

  let sessionSnapshot: Partial<UserPreferences> = {};
  if (session) {
    try {
      const rawJson = session.getItem(SESSION_PREFS_KEY);
      if (rawJson) {
        sessionSnapshot = JSON.parse(rawJson) as Partial<UserPreferences>;
      }
    } catch {
      sessionSnapshot = {};
    }
  }

  return {
    locale:
      normalizeLocale(rawLocale) ??
      normalizeLocale(sessionSnapshot.locale) ??
      DEFAULT_USER_PREFERENCES.locale,
    theme:
      normalizeTheme(rawTheme) ??
      normalizeTheme(sessionSnapshot.theme) ??
      DEFAULT_USER_PREFERENCES.theme,
    density:
      normalizeDensity(rawDensity) ??
      normalizeDensity(sessionSnapshot.density) ??
      DEFAULT_USER_PREFERENCES.density,
    updated_at: typeof sessionSnapshot.updated_at === "string" ? sessionSnapshot.updated_at : "",
  };
}

export function writeStoredPreferencesSnapshot(
  patch: Partial<UserPreferences>,
  local?: StorageLike | null,
  session?: StorageLike | null,
): UserPreferences {
  const current = readStoredPreferencesSnapshot(local, session);
  const next: UserPreferences = {
    locale: normalizeLocale(patch.locale) ?? current.locale,
    theme: normalizeTheme(patch.theme) ?? current.theme,
    density: normalizeDensity(patch.density) ?? current.density,
    updated_at: patch.updated_at ?? current.updated_at ?? "",
  };

  writeStoredValue(LOCALE_STORAGE_KEY, next.locale, local, session);
  writeStoredValue(THEME_STORAGE_KEY, next.theme, local, session);
  writeStoredValue(DENSITY_STORAGE_KEY, next.density, local, session);

  if (session) {
    try {
      session.setItem(SESSION_PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore sessionStorage failures
    }
  }

  return next;
}

export function hasAnyStoredPreference(
  local?: StorageLike | null,
  session?: StorageLike | null,
): boolean {
  return Boolean(
    readStoredValue(LOCALE_STORAGE_KEY, local, session) ||
      readStoredValue(THEME_STORAGE_KEY, local, session) ||
      readStoredValue(DENSITY_STORAGE_KEY, local, session),
  );
}

export function reconcileServerPreferences(input: {
  local: UserPreferences;
  server: UserPreferences;
  hasLocalExplicitValues: boolean;
}): { resolved: UserPreferences; shouldPushToServer: boolean } {
  const serverHasRecord = Boolean(input.server.updated_at && input.server.updated_at.trim());

  if (serverHasRecord) {
    return {
      resolved: {
        locale: normalizeLocale(input.server.locale) ?? DEFAULT_USER_PREFERENCES.locale,
        theme: normalizeTheme(input.server.theme) ?? DEFAULT_USER_PREFERENCES.theme,
        density: normalizeDensity(input.server.density) ?? DEFAULT_USER_PREFERENCES.density,
        updated_at: input.server.updated_at,
      },
      shouldPushToServer: false,
    };
  }

  if (input.hasLocalExplicitValues) {
    return {
      resolved: {
        locale: normalizeLocale(input.local.locale) ?? DEFAULT_USER_PREFERENCES.locale,
        theme: normalizeTheme(input.local.theme) ?? DEFAULT_USER_PREFERENCES.theme,
        density: normalizeDensity(input.local.density) ?? DEFAULT_USER_PREFERENCES.density,
        updated_at: input.local.updated_at ?? "",
      },
      shouldPushToServer: true,
    };
  }

  return {
    resolved: { ...DEFAULT_USER_PREFERENCES },
    shouldPushToServer: false,
  };
}
