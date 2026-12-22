import type { Request } from "express";
import { requestOrigin } from "./auth.guard";

export interface AppConfig {
  name: string;
  shortName: string;
  slug: string;
  tagline: string;
  taglineAr: string;
  company: string;
  supportEmail: string;
  appUrl: string;
  appUrlConfigured: boolean;
  mcpPublicOrigin: string;
  agentServerUrl: string;
  agentBinaryName: string;
}

const DEFAULT_APP_NAME = "Momken Terminal";
const DEFAULT_TAGLINE = "Devices & infrastructure";
const DEFAULT_TAGLINE_AR = "الأجهزة والبنية التحتية";
const DEFAULT_APP_URL = "http://localhost:3000";
const DEFAULT_AGENT_BINARY = "momken-terminal-agent";

export function slugifyAppName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "momken-terminal";
}

export function deriveShortName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "Momken";
  const firstWord = trimmed.split(/\s+/)[0];
  return firstWord || trimmed;
}

export function normalizeHttpUrl(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return trimmed;
  } catch {
    return "";
  }
}

export function normalizeOriginUrl(raw: string | undefined): string {
  const normalized = normalizeHttpUrl(raw);
  if (!normalized) return "";
  try {
    return new URL(normalized).origin;
  } catch {
    return "";
  }
}

function sanitizeAgentBinaryName(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return DEFAULT_AGENT_BINARY;
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._-]/g, "");
  return cleaned || DEFAULT_AGENT_BINARY;
}

export function readAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const name = env.APP_NAME?.trim() || DEFAULT_APP_NAME;
  const shortName = env.APP_SHORT_NAME?.trim() || deriveShortName(name);
  const slug = env.APP_SLUG?.trim() ? slugifyAppName(env.APP_SLUG) : slugifyAppName(name);
  const tagline = env.APP_TAGLINE?.trim() || DEFAULT_TAGLINE;
  const taglineAr = env.APP_TAGLINE_AR?.trim() || DEFAULT_TAGLINE_AR;
  const company = env.APP_COMPANY?.trim() || shortName;
  const supportEmail = env.APP_SUPPORT_EMAIL?.trim() || "";

  const normalizedAppUrl = normalizeHttpUrl(env.APP_URL);
  const appUrl = normalizedAppUrl || DEFAULT_APP_URL;
  const appUrlConfigured = Boolean(normalizedAppUrl);

  const mcpPublicOrigin =
    normalizeOriginUrl(env.MCP_PUBLIC_ORIGIN) ||
    normalizeOriginUrl(env.APP_URL) ||
    "";

  const agentServerUrl =
    normalizeHttpUrl(env.AGENT_SERVER_URL) ||
    mcpPublicOrigin ||
    normalizedAppUrl ||
    "";

  const agentBinaryName = sanitizeAgentBinaryName(env.AGENT_BINARY_NAME);

  return {
    name,
    shortName,
    slug,
    tagline,
    taglineAr,
    company,
    supportEmail,
    appUrl,
    appUrlConfigured,
    mcpPublicOrigin,
    agentServerUrl,
    agentBinaryName,
  };
}

export function resolvePublicOrigin(
  req: Request,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured =
    normalizeOriginUrl(env.MCP_PUBLIC_ORIGIN) ||
    normalizeOriginUrl(env.APP_URL);
  if (configured) return configured;
  return requestOrigin(req).replace(/\/+$/, "");
}

export function resolveAgentServerUrl(
  req: Request,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured =
    normalizeHttpUrl(env.AGENT_SERVER_URL) ||
    normalizeOriginUrl(env.MCP_PUBLIC_ORIGIN) ||
    normalizeHttpUrl(env.APP_URL);
  if (configured) return configured;
  return requestOrigin(req).replace(/\/+$/, "");
}

export function toPublicAppConfigPayload(cfg: AppConfig = readAppConfig()) {
  const rawMode = (process.env.REGISTRATION_MODE?.trim() || "closed").toLowerCase();
  const registrationMode =
    rawMode === "open"
      ? "open"
      : rawMode === "invite" || rawMode === "invite_only"
        ? "invite"
        : "closed";
  return {
    app_name: cfg.name,
    app_short_name: cfg.shortName,
    app_slug: cfg.slug,
    app_tagline: cfg.tagline,
    app_tagline_ar: cfg.taglineAr,
    app_company: cfg.company,
    support_email: cfg.supportEmail,
    app_url: cfg.appUrl,
    mcp_public_origin: cfg.mcpPublicOrigin,
    agent_server_url: cfg.agentServerUrl,
    agent_binary_name: cfg.agentBinaryName,
    registration_mode: registrationMode,
    version: "0.3.0",
  };
}
