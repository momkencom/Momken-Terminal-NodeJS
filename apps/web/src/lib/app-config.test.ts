import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_APP_CONFIG,
  parseAllowedDevOrigins,
  readServerAppConfig,
  replaceBrandName,
  splitBrandWordmark,
} from "./app-config.ts";

test("readServerAppConfig uses defaults when env is empty", () => {
  assert.deepEqual(readServerAppConfig({}), DEFAULT_APP_CONFIG);
});

test("readServerAppConfig prefers runtime APP_* vars over NEXT_PUBLIC_* vars", () => {
  const cfg = readServerAppConfig({
    APP_NAME: "Horizon Ops",
    NEXT_PUBLIC_APP_NAME: "Fallback Name",
    APP_URL: "https://horizon.example.com/",
    NEXT_PUBLIC_APP_URL: "https://old.example.com",
    APP_TAGLINE: "Fleet control plane",
    APP_TAGLINE_AR: "منصة إدارة الأسطول",
    APP_COMPANY: "Horizon Corp",
    APP_SUPPORT_EMAIL: "ops@horizon.example.com",
  });
  assert.equal(cfg.name, "Horizon Ops");
  assert.equal(cfg.shortName, "Horizon");
  assert.equal(cfg.slug, "horizon-ops");
  assert.equal(cfg.appUrl, "https://horizon.example.com");
  assert.equal(cfg.mcpPublicOrigin, "https://horizon.example.com");
  assert.equal(cfg.agentServerUrl, "https://horizon.example.com");
  assert.equal(cfg.tagline, "Fleet control plane");
  assert.equal(cfg.taglineAr, "منصة إدارة الأسطول");
  assert.equal(cfg.company, "Horizon Corp");
  assert.equal(cfg.supportEmail, "ops@horizon.example.com");
});

test("readServerAppConfig falls back to NEXT_PUBLIC_* vars when APP_* vars are absent", () => {
  const cfg = readServerAppConfig({
    NEXT_PUBLIC_APP_NAME: "Cloud Pilot",
    NEXT_PUBLIC_APP_URL: "https://pilot.example.com",
  });
  assert.equal(cfg.name, "Cloud Pilot");
  assert.equal(cfg.slug, "cloud-pilot");
  assert.equal(cfg.appUrl, "https://pilot.example.com");
});

test("splitBrandWordmark splits multi-word and single-word app names", () => {
  assert.deepEqual(splitBrandWordmark({ name: "Momken Terminal", shortName: "Momken" }), {
    primary: "momken",
    secondary: "TERMINAL",
  });
  assert.deepEqual(splitBrandWordmark({ name: "Acme Cloud Ops", shortName: "Acme" }), {
    primary: "acme",
    secondary: "CLOUD OPS",
  });
  assert.deepEqual(splitBrandWordmark({ name: "Sentinel", shortName: "Sentinel" }), {
    primary: "sentinel",
    secondary: "",
  });
});

test("replaceBrandName replaces default brand references cleanly", () => {
  assert.equal(
    replaceBrandName("Sign in to Momken Terminal", "Acme Ops"),
    "Sign in to Acme Ops",
  );
  assert.equal(
    replaceBrandName("Sign in to Momken Terminal", "Momken Terminal"),
    "Sign in to Momken Terminal",
  );
});

test("parseAllowedDevOrigins merges comma-separated origins without duplicates", () => {
  const origins = parseAllowedDevOrigins("ops.example.com, localhost, *.custom.dev");
  assert.ok(origins.includes("dev.terminal.momken.com"));
  assert.ok(origins.includes("ops.example.com"));
  assert.ok(origins.includes("*.custom.dev"));
  assert.equal(origins.filter((item) => item === "localhost").length, 1);
});
