import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import type { Request } from "express";

type AppConfigModule = typeof import("../src/common/app-config");
const require = createRequire(`${process.cwd()}/test/app-config.test.ts`);
const {
  normalizeHttpUrl,
  readAppConfig,
  resolveAgentServerUrl,
  resolvePublicOrigin,
  slugifyAppName,
} = require("../dist/common/app-config.js") as AppConfigModule;

function fakeReq(headers: Record<string, string> = {}): Request {
  return {
    headers,
    protocol: "http",
  } as unknown as Request;
}

test("readAppConfig falls back to Momken Terminal defaults when env vars are unset", () => {
  const cfg = readAppConfig({});
  assert.equal(cfg.name, "Momken Terminal");
  assert.equal(cfg.shortName, "Momken");
  assert.equal(cfg.slug, "momken-terminal");
  assert.equal(cfg.company, "Momken");
  assert.equal(cfg.appUrl, "http://localhost:3000");
  assert.equal(cfg.appUrlConfigured, false);
  assert.equal(cfg.mcpPublicOrigin, "");
  assert.equal(cfg.agentServerUrl, "");
  assert.equal(cfg.agentBinaryName, "momken-terminal-agent");
});

test("readAppConfig derives slug, shortName, company, and origins from APP_NAME and APP_URL", () => {
  const cfg = readAppConfig({
    APP_NAME: "Acme Cloud Ops",
    APP_URL: "https://ops.acme.example///",
    APP_SUPPORT_EMAIL: "support@acme.example",
  });
  assert.equal(cfg.name, "Acme Cloud Ops");
  assert.equal(cfg.shortName, "Acme");
  assert.equal(cfg.slug, "acme-cloud-ops");
  assert.equal(cfg.company, "Acme");
  assert.equal(cfg.supportEmail, "support@acme.example");
  assert.equal(cfg.appUrl, "https://ops.acme.example");
  assert.equal(cfg.appUrlConfigured, true);
  assert.equal(cfg.mcpPublicOrigin, "https://ops.acme.example");
  assert.equal(cfg.agentServerUrl, "https://ops.acme.example");
});

test("explicit MCP_PUBLIC_ORIGIN, AGENT_SERVER_URL, and AGENT_BINARY_NAME override defaults safely", () => {
  const cfg = readAppConfig({
    APP_NAME: "Infra Deck",
    APP_SLUG: "Infra_Deck!",
    APP_SHORT_NAME: "Deck",
    APP_COMPANY: "Deck Labs Inc.",
    APP_URL: "https://deck.example.com/portal/",
    MCP_PUBLIC_ORIGIN: "https://mcp.example.com/custom",
    AGENT_SERVER_URL: "https://agent.example.com/",
    AGENT_BINARY_NAME: "deck-agent/bad;rm",
  });
  assert.equal(cfg.slug, "infra-deck");
  assert.equal(cfg.shortName, "Deck");
  assert.equal(cfg.company, "Deck Labs Inc.");
  assert.equal(cfg.mcpPublicOrigin, "https://mcp.example.com");
  assert.equal(cfg.agentServerUrl, "https://agent.example.com");
  assert.equal(cfg.agentBinaryName, "deck-agentbadrm");
});

test("normalizeHttpUrl rejects non-http protocols and malformed URLs", () => {
  assert.equal(normalizeHttpUrl("javascript:alert(1)"), "");
  assert.equal(normalizeHttpUrl("ftp://example.com"), "");
  assert.equal(normalizeHttpUrl("not-a-url"), "");
  assert.equal(normalizeHttpUrl("https://ok.example.com/"), "https://ok.example.com");
});

test("slugifyAppName handles Unicode or symbol-only values cleanly", () => {
  assert.equal(slugifyAppName("My Ops Console v2!"), "my-ops-console-v2");
  assert.equal(slugifyAppName("منصة العمليات"), "momken-terminal");
});

test("resolvePublicOrigin and resolveAgentServerUrl honor env precedence over request headers", () => {
  const req = fakeReq({ "x-forwarded-proto": "https", "x-forwarded-host": "req.example.com" });
  assert.equal(resolvePublicOrigin(req, {}), "https://req.example.com");
  assert.equal(
    resolvePublicOrigin(req, { APP_URL: "https://app.example.com/sub" }),
    "https://app.example.com",
  );
  assert.equal(
    resolvePublicOrigin(req, {
      APP_URL: "https://app.example.com",
      MCP_PUBLIC_ORIGIN: "https://mcp.example.com",
    }),
    "https://mcp.example.com",
  );
  assert.equal(
    resolveAgentServerUrl(req, {
      APP_URL: "https://app.example.com",
      MCP_PUBLIC_ORIGIN: "https://mcp.example.com",
      AGENT_SERVER_URL: "https://agents.example.com/",
    }),
    "https://agents.example.com",
  );
});
