export interface AppConfig {
  name: string;
  shortName: string;
  slug: string;
  tagline: string;
  taglineAr: string;
  company: string;
  supportEmail: string;
  appUrl: string;
  mcpPublicOrigin: string;
  agentServerUrl: string;
  agentBinaryName: string;
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  name: "Momken Terminal",
  shortName: "Momken",
  slug: "momken-terminal",
  tagline: "Devices & infrastructure",
  taglineAr: "الأجهزة والبنية التحتية",
  company: "Momken",
  supportEmail: "",
  appUrl: "http://localhost:3000",
  mcpPublicOrigin: "",
  agentServerUrl: "",
  agentBinaryName: "momken-terminal-agent",
};

export function slugifyAppName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || DEFAULT_APP_CONFIG.slug;
}

export function deriveShortName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return DEFAULT_APP_CONFIG.shortName;
  return trimmed.split(/\s+/)[0] || trimmed;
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
  if (!trimmed) return DEFAULT_APP_CONFIG.agentBinaryName;
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._-]/g, "");
  return cleaned || DEFAULT_APP_CONFIG.agentBinaryName;
}

export function readServerAppConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const name =
    env.APP_NAME?.trim() ||
    env.NEXT_PUBLIC_APP_NAME?.trim() ||
    DEFAULT_APP_CONFIG.name;
  const shortName =
    env.APP_SHORT_NAME?.trim() ||
    env.NEXT_PUBLIC_APP_SHORT_NAME?.trim() ||
    deriveShortName(name);
  const rawSlug = env.APP_SLUG?.trim() || env.NEXT_PUBLIC_APP_SLUG?.trim();
  const slug = rawSlug ? slugifyAppName(rawSlug) : slugifyAppName(name);
  const tagline =
    env.APP_TAGLINE?.trim() ||
    env.NEXT_PUBLIC_APP_TAGLINE?.trim() ||
    DEFAULT_APP_CONFIG.tagline;
  const taglineAr =
    env.APP_TAGLINE_AR?.trim() ||
    env.NEXT_PUBLIC_APP_TAGLINE_AR?.trim() ||
    DEFAULT_APP_CONFIG.taglineAr;
  const company =
    env.APP_COMPANY?.trim() ||
    env.NEXT_PUBLIC_APP_COMPANY?.trim() ||
    shortName;
  const supportEmail =
    env.APP_SUPPORT_EMAIL?.trim() ||
    env.NEXT_PUBLIC_APP_SUPPORT_EMAIL?.trim() ||
    "";

  const rawAppUrl = env.APP_URL || env.NEXT_PUBLIC_APP_URL;
  const normalizedAppUrl = normalizeHttpUrl(rawAppUrl);
  const appUrl = normalizedAppUrl || DEFAULT_APP_CONFIG.appUrl;

  const mcpPublicOrigin =
    normalizeOriginUrl(env.MCP_PUBLIC_ORIGIN) ||
    normalizeOriginUrl(rawAppUrl) ||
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
    mcpPublicOrigin,
    agentServerUrl,
    agentBinaryName,
  };
}

export function splitBrandWordmark(cfg: Pick<AppConfig, "name" | "shortName">): {
  primary: string;
  secondary: string;
} {
  const words = cfg.name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return {
      primary: words[0].toLowerCase(),
      secondary: words.slice(1).join(" ").toUpperCase(),
    };
  }
  return {
    primary: (words[0] || cfg.shortName || "app").toLowerCase(),
    secondary: "",
  };
}

export function replaceBrandName(text: string, appName: string): string {
  if (appName === DEFAULT_APP_CONFIG.name) return text;
  return text.replaceAll(DEFAULT_APP_CONFIG.name, appName);
}

export function parseAllowedDevOrigins(
  raw: string | undefined,
  defaults: readonly string[] = ["dev.terminal.momken.com", "127.0.0.1", "localhost", "*.run.app"],
): string[] {
  const extras = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return Array.from(new Set([...defaults, ...extras]));
}
