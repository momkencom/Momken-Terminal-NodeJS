import test from "node:test";
import assert from "node:assert/strict";
import {
  DENSITY_STORAGE_KEY,
  LOCALE_STORAGE_KEY,
  SESSION_PREFS_KEY,
  THEME_STORAGE_KEY,
  hasAnyStoredPreference,
  normalizeDensity,
  normalizeLocale,
  normalizeTheme,
  readStoredPreferencesSnapshot,
  reconcileServerPreferences,
  writeStoredPreferencesSnapshot,
  type StorageLike,
} from "./preferences-sync.ts";

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key) {
      return map.get(key) ?? null;
    },
    setItem(key, value) {
      map.set(key, value);
    },
  };
}

test("normalizes valid locale, theme, and density values and rejects invalid inputs", () => {
  assert.equal(normalizeLocale("ar"), "ar");
  assert.equal(normalizeLocale(" EN "), "en");
  assert.equal(normalizeLocale("fr"), null);

  assert.equal(normalizeTheme("dark"), "dark");
  assert.equal(normalizeTheme("LIGHT"), "light");
  assert.equal(normalizeTheme("system"), "system");
  assert.equal(normalizeTheme("midnight"), null);

  assert.equal(normalizeDensity("compact"), "compact");
  assert.equal(normalizeDensity("comfortable"), "comfortable");
  assert.equal(normalizeDensity("wide"), null);
});

test("writes preferences to both localStorage and sessionStorage and falls back cleanly", () => {
  const local = createMemoryStorage();
  const session = createMemoryStorage();

  assert.equal(hasAnyStoredPreference(local, session), false);

  const saved = writeStoredPreferencesSnapshot(
    { locale: "en", theme: "dark", density: "compact", updated_at: "2026-12-18T12:00:00Z" },
    local,
    session,
  );
  assert.equal(saved.locale, "en");
  assert.equal(saved.theme, "dark");
  assert.equal(saved.density, "compact");
  assert.equal(local.getItem(LOCALE_STORAGE_KEY), "en");
  assert.equal(local.getItem(THEME_STORAGE_KEY), "dark");
  assert.equal(local.getItem(DENSITY_STORAGE_KEY), "compact");
  assert.equal(session.getItem(LOCALE_STORAGE_KEY), "en");
  assert.ok(session.getItem(SESSION_PREFS_KEY));
  assert.equal(hasAnyStoredPreference(local, session), true);

  // If localStorage is cleared/unavailable, sessionStorage fallback restores values
  const emptyLocal = createMemoryStorage();
  const restored = readStoredPreferencesSnapshot(emptyLocal, session);
  assert.equal(restored.locale, "en");
  assert.equal(restored.theme, "dark");
  assert.equal(restored.density, "compact");
});

test("reconciles DB preferences on login vs first-time local setup", () => {
  // Server DB has saved preferences -> server wins for cross-device sync
  const fromDb = reconcileServerPreferences({
    local: { locale: "ar", theme: "system", density: "comfortable" },
    server: {
      locale: "en",
      theme: "dark",
      density: "compact",
      updated_at: "2026-12-18T10:00:00Z",
    },
    hasLocalExplicitValues: true,
  });
  assert.equal(fromDb.shouldPushToServer, false);
  assert.equal(fromDb.resolved.locale, "en");
  assert.equal(fromDb.resolved.theme, "dark");
  assert.equal(fromDb.resolved.density, "compact");

  // Brand-new account with empty updated_at + user chose English/Dark pre-login -> pushes to DB
  const pushFirstLogin = reconcileServerPreferences({
    local: { locale: "en", theme: "dark", density: "comfortable" },
    server: { locale: "ar", theme: "system", density: "comfortable", updated_at: "" },
    hasLocalExplicitValues: true,
  });
  assert.equal(pushFirstLogin.shouldPushToServer, true);
  assert.equal(pushFirstLogin.resolved.locale, "en");
  assert.equal(pushFirstLogin.resolved.theme, "dark");
});
