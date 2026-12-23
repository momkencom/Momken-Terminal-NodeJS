"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, RefreshCw, Unlink, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useAdmin } from "@/components/providers";
import { formatDateTime } from "@/lib/format";
import type { AdminOAuthConnectionRow, AdminOAuthProviderRow } from "@/lib/types";

type OAuthTab = "providers" | "connections";

export function OAuthView() {
  const { ar } = useAdmin();
  const [tab, setTab] = useState<OAuthTab>("providers");
  const [providers, setProviders] = useState<AdminOAuthProviderRow[]>([]);
  const [connections, setConnections] = useState<AdminOAuthConnectionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editing, setEditing] = useState<AdminOAuthProviderRow | null>(null);
  const [pKind, setPKind] = useState<"oauth2" | "github_app" | "oauth2_pkce">("oauth2");
  const [pClientId, setPClientId] = useState("");
  const [pClientSecret, setPClientSecret] = useState("");
  const [pEnvPrefix, setPEnvPrefix] = useState("");
  const [pAuthorizeUrl, setPAuthorizeUrl] = useState("");
  const [pTokenUrl, setPTokenUrl] = useState("");
  const [pUserinfoUrl, setPUserinfoUrl] = useState("");
  const [pRevokeUrl, setPRevokeUrl] = useState("");
  const [pScopes, setPScopes] = useState("");
  const [pUsePkce, setPUsePkce] = useState(true);
  const [pEnabled, setPEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    | { kind: "reset_secret"; appId: string; appName: string }
    | { kind: "disconnect"; connectionId: string; label: string; email: string }
    | null
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, cRes] = await Promise.all([
        fetch("/api/v1/admin/oauth-providers", { cache: "no-store" }),
        fetch("/api/v1/admin/oauth-connections", { cache: "no-store" }),
      ]);
      if (pRes.ok) setProviders(await pRes.json());
      if (cRes.ok) setConnections(await cRes.json());
    } catch {
      toast.error(ar ? "تعذّر تحميل بيانات OAuth" : "Failed to load OAuth data");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [pRes, cRes] = await Promise.all([
          fetch("/api/v1/admin/oauth-providers", { cache: "no-store" }),
          fetch("/api/v1/admin/oauth-connections", { cache: "no-store" }),
        ]);
        if (!cancelled && pRes.ok) setProviders(await pRes.json());
        if (!cancelled && cRes.ok) setConnections(await cRes.json());
      } catch {
        if (!cancelled) {
          toast.error(
            document.documentElement.lang === "ar"
              ? "تعذّر تحميل بيانات OAuth"
              : "Failed to load OAuth data",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function openEditor(p: AdminOAuthProviderRow) {
    setEditing(p);
    setPKind(p.provider_kind);
    setPClientId(p.client_id);
    setPClientSecret("");
    setPEnvPrefix(p.env_prefix);
    setPAuthorizeUrl(p.authorize_url);
    setPTokenUrl(p.token_url);
    setPUserinfoUrl(p.userinfo_url);
    setPRevokeUrl(p.revoke_url);
    setPScopes(p.default_scopes.join(" "));
    setPUsePkce(p.use_pkce);
    setPEnabled(p.enabled);
  }

  async function saveProvider(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        provider_kind: pKind,
        client_id: pClientId.trim(),
        env_prefix: pEnvPrefix.trim(),
        authorize_url: pAuthorizeUrl.trim(),
        token_url: pTokenUrl.trim(),
        userinfo_url: pUserinfoUrl.trim(),
        revoke_url: pRevokeUrl.trim(),
        default_scopes: pScopes
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        use_pkce: pUsePkce,
        enabled: pEnabled,
      };
      if (pClientSecret.trim()) payload.client_secret = pClientSecret.trim();
      const res = await fetch(`/api/v1/admin/oauth-providers/${editing.app_id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? "تم حفظ إعدادات المزود" : "Provider settings saved");
      setEditing(null);
      setPClientSecret("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل الحفظ" : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function runConfirmedAction() {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      if (confirmAction.kind === "reset_secret") {
        const res = await fetch(`/api/v1/admin/oauth-providers/${confirmAction.appId}/reset-secret`, {
          method: "POST",
        });
        if (!res.ok) {
          toast.error(`HTTP ${res.status}`);
          return;
        }
        toast.success(ar ? "تم مسح السر المخزن" : "Stored secret cleared");
      } else {
        const res = await fetch(`/api/v1/admin/oauth-connections/${confirmAction.connectionId}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          toast.error(`HTTP ${res.status}`);
          return;
        }
        toast.success(ar ? "تم فصل الحساب وإلغاء الرموز" : "Connection revoked");
      }
      setConfirmAction(null);
      await load();
    } finally {
      setConfirmBusy(false);
    }
  }

  async function copyCallback(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex w-fit items-center gap-1 rounded-lg bg-muted p-1">
          <button
            type="button"
            onClick={() => setTab("providers")}
            className={`min-h-[44px] rounded-md px-3.5 text-xs font-medium whitespace-nowrap sm:min-h-[36px] ${
              tab === "providers"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {ar ? `المزودون (${providers.length})` : `Providers (${providers.length})`}
          </button>
          <button
            type="button"
            onClick={() => setTab("connections")}
            className={`min-h-[44px] rounded-md px-3.5 text-xs font-medium whitespace-nowrap sm:min-h-[36px] ${
              tab === "connections"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {ar ? `الحسابات المرتبطة (${connections.length})` : `Connections (${connections.length})`}
          </button>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-muted disabled:opacity-60 sm:self-auto"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{ar ? "تحديث" : "Refresh"}</span>
        </button>
      </div>

      {tab === "providers" ? (
        <div className="grid gap-4 md:grid-cols-2">
          {providers.map((p) => (
            <div key={p.id} className="min-w-0 space-y-3 overflow-hidden rounded-2xl border border-border bg-card p-4 sm:p-5">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate font-semibold text-foreground">{p.app_name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {p.provider_kind} · {p.source} · {p.configured ? (ar ? "مهيأ" : "Configured") : (ar ? "غير مهيأ" : "Unconfigured")}
                  </p>
                </div>
                <span
                  className={`shrink-0 text-xs font-medium ${
                    p.enabled && p.configured ? "text-[#10a37f]" : "text-muted-foreground"
                  }`}
                >
                  {p.enabled ? (ar ? "مفعّل" : "Enabled") : ar ? "معطّل" : "Disabled"}
                </span>
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-1.5 sm:py-2">
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                  {p.callback_url}
                </span>
                <button
                  type="button"
                  onClick={() => void copyCallback(p.id, p.callback_url)}
                  aria-label={ar ? "نسخ رابط الاستدعاء" : "Copy callback URL"}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground sm:min-h-[32px] sm:min-w-[32px]"
                >
                  {copiedId === p.id ? <Check className="size-3.5 text-[#10a37f]" /> : <Copy className="size-3.5" />}
                </button>
              </div>

              <p className="text-xs tabular-nums text-muted-foreground">
                {p.active_connections} {ar ? "اتصال نشط" : "active"} · {p.needs_reauth_connections}{" "}
                {ar ? "تحتاج إعادة ربط" : "needs re-auth"}
              </p>

              <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => openEditor(p)}
                  className="min-h-[44px] rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 sm:min-h-[36px] sm:px-3.5"
                >
                  {ar ? "إعداد المزود" : "Configure"}
                </button>
                {p.has_client_secret && (
                  <button
                    type="button"
                    onClick={() => setConfirmAction({ kind: "reset_secret", appId: p.app_id, appName: p.app_name })}
                    className="min-h-[44px] px-2 text-xs font-medium text-destructive hover:underline sm:min-h-[36px]"
                  >
                    {ar ? "مسح السر" : "Reset secret"}
                  </button>
                )}
              </div>
            </div>
          ))}
          {!loading && providers.length === 0 && (
            <p className="col-span-full rounded-2xl border border-border bg-card p-10 text-center text-xs text-muted-foreground">
              {ar ? "لا توجد مزودات OAuth مسجلة." : "No OAuth providers registered."}
            </p>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <ul className="divide-y divide-border">
            {connections.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {c.app_name} · {c.external_account_label || c.provider_key}
                  </p>
                  <p className="truncate text-start text-xs text-muted-foreground" dir="ltr">
                    {c.user_email} · {c.status} · {formatDateTime(c.updated_at, ar ? "ar" : "en")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      kind: "disconnect",
                      connectionId: c.id,
                      label: c.external_account_label || c.provider_key,
                      email: c.user_email,
                    })
                  }
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 self-start text-xs font-medium text-destructive hover:underline sm:min-h-[36px] sm:self-auto"
                >
                  <Unlink className="size-3.5" />
                  <span>{ar ? "فصل الحساب" : "Disconnect"}</span>
                </button>
              </li>
            ))}
            {!loading && connections.length === 0 && (
              <li className="px-5 py-10 text-center text-xs text-muted-foreground">
                {ar ? "لا توجد حسابات مرتبطة." : "No OAuth connections found."}
              </li>
            )}
          </ul>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
          <div className="max-h-[90svh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-6">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-semibold text-foreground">
                {ar ? `إعداد ${editing.app_name}` : `Configure ${editing.app_name}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label={ar ? "إغلاق" : "Close"}
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={saveProvider} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium">{ar ? "النوع" : "Kind"}</label>
                  <select
                    value={pKind}
                    onChange={(e) => setPKind(e.target.value as "oauth2" | "github_app" | "oauth2_pkce")}
                    className="min-h-[40px] w-full rounded-lg border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="oauth2">oauth2</option>
                    <option value="oauth2_pkce">oauth2_pkce</option>
                    <option value="github_app">github_app</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium">Env prefix</label>
                  <input
                    dir="ltr"
                    value={pEnvPrefix}
                    onChange={(e) => setPEnvPrefix(e.target.value)}
                    placeholder="GITHUB"
                    className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Client ID</label>
                <input
                  dir="ltr"
                  value={pClientId}
                  onChange={(e) => setPClientId(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">
                  {ar ? "Client Secret (اتركه فارغاً للإبقاء على الحالي)" : "Client Secret (leave blank to keep existing)"}
                </label>
                <input
                  type="password"
                  dir="ltr"
                  value={pClientSecret}
                  onChange={(e) => setPClientSecret(e.target.value)}
                  placeholder="••••••••"
                  className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Authorize URL</label>
                <input
                  required
                  dir="ltr"
                  value={pAuthorizeUrl}
                  onChange={(e) => setPAuthorizeUrl(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Token URL</label>
                <input
                  required
                  dir="ltr"
                  value={pTokenUrl}
                  onChange={(e) => setPTokenUrl(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium">Userinfo URL</label>
                  <input
                    dir="ltr"
                    value={pUserinfoUrl}
                    onChange={(e) => setPUserinfoUrl(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium">Revoke URL</label>
                  <input
                    dir="ltr"
                    value={pRevokeUrl}
                    onChange={(e) => setPRevokeUrl(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Scopes</label>
                <input
                  dir="ltr"
                  value={pScopes}
                  onChange={(e) => setPScopes(e.target.value)}
                  placeholder="read:user repo"
                  className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pUsePkce}
                    onChange={(e) => setPUsePkce(e.target.checked)}
                    className="size-4 rounded border-input"
                  />
                  <span>PKCE</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pEnabled}
                    onChange={(e) => setPEnabled(e.target.checked)}
                    className="size-4 rounded border-input"
                  />
                  <span>{ar ? "مفعّل" : "Enabled"}</span>
                </label>
              </div>
              <div className="flex items-center justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="min-h-[40px] rounded-lg border border-border px-4 text-xs font-medium hover:bg-muted"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
                >
                  {saving ? (ar ? "جارٍ الحفظ..." : "Saving...") : ar ? "حفظ" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction?.kind === "reset_secret"
            ? ar
              ? "مسح سر OAuth المخزن"
              : "Reset stored OAuth secret"
            : ar
              ? "فصل حساب OAuth"
              : "Disconnect OAuth account"
        }
        description={
          confirmAction?.kind === "reset_secret"
            ? ar
              ? `سيتم حذف Client Secret المخزن لمزود "${confirmAction.appName}" مما قد يوقف ربط الحسابات الجديدة حتى إعادة إعداده.`
              : `This clears the stored client secret for "${confirmAction.appName}". New OAuth logins will fail until a new secret is configured.`
            : confirmAction?.kind === "disconnect"
              ? ar
                ? `سيتم إلغاء الاتصال "${confirmAction.label}" للمستخدم ${confirmAction.email} فوراً.`
                : `Revoke and disconnect "${confirmAction.label}" for ${confirmAction.email} immediately?`
              : ""
        }
        confirmLabel={
          confirmAction?.kind === "reset_secret"
            ? ar
              ? "مسح السر"
              : "Reset secret"
            : ar
              ? "فصل الحساب"
              : "Disconnect"
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        busy={confirmBusy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={runConfirmedAction}
      />
    </div>
  );
}
