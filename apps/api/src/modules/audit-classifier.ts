export type AuditCategory =
  | "operations"
  | "security"
  | "alerts"
  | "webhooks"
  | "mcp"
  | "settings";

export type AuditClassificationStatus = "ok" | "warning" | "error";

export function classifyAuditAction(action: string, resourceType: string): AuditCategory {
  const lower = action.toLowerCase();
  if (lower.startsWith("alert_thresholds.") || lower.startsWith("settings.")) return "settings";
  if (lower.startsWith("webhook.")) return "webhooks";
  if (lower.includes("mcp") || lower.includes("oauth") || lower.includes("agent")) return "mcp";
  if (
    lower.includes("key") ||
    lower.includes("secret") ||
    lower.includes("auth") ||
    lower.includes("privileged") ||
    resourceType === "secret"
  ) {
    return "security";
  }
  return "operations";
}

export function classifyAuditStatus(
  action: string,
  metadata: Record<string, unknown> = {},
): AuditClassificationStatus {
  const lower = action.toLowerCase();
  if (lower.includes("rolled_back") || lower.includes("denied")) return "warning";
  if (lower.includes("failed") || lower.includes("error")) return "error";
  if (typeof metadata.exit_code === "number" && metadata.exit_code !== 0) return "error";
  return "ok";
}
