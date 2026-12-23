"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useAdmin } from "@/components/providers";
import type { AdminMarketplaceRow } from "@/lib/types";

export function MarketplaceView() {
  const { ar } = useAdmin();
  const [apps, setApps] = useState<AdminMarketplaceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [appType, setAppType] = useState<"mcp" | "openapi">("mcp");
  const [authType, setAuthType] = useState("api_key");
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AdminMarketplaceRow | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/admin/marketplace", { cache: "no-store" });
      if (res.ok) setApps(await res.json());
    } catch {
      toast.error(ar ? "تعذّر تحميل المتجر" : "Failed to load marketplace");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/v1/admin/marketplace", { cache: "no-store" });
        if (!cancelled && res.ok) setApps(await res.json());
      } catch {
        if (!cancelled) {
          toast.error(
            document.documentElement.lang === "ar"
              ? "تعذّر تحميل المتجر"
              : "Failed to load marketplace",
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.slug.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q),
    );
  }, [apps, search]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch("/api/v1/admin/marketplace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          endpoint_url: endpointUrl.trim(),
          app_type: appType,
          auth_type: authType,
          verified: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? "تم نشر التطبيق" : "App published");
      setName("");
      setEndpointUrl("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل النشر" : "Publish failed");
    } finally {
      setCreating(false);
    }
  }

  async function patchApp(appId: string, patch: Record<string, unknown>) {
    const res = await fetch(`/api/v1/admin/marketplace/${appId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      toast.error(`HTTP ${res.status}`);
      return;
    }
    await load();
  }

  async function confirmDeleteApp() {
    if (!pendingDelete) return;
    setConfirmBusy(true);
    try {
      const res = await fetch(`/api/v1/admin/marketplace/${pendingDelete.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error(`HTTP ${res.status}`);
        return;
      }
      toast.success(ar ? "تم حذف التطبيق" : "App removed");
      setPendingDelete(null);
      await load();
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "بحث في التطبيقات..." : "Search marketplace apps..."}
            className="min-h-[40px] w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm"
          />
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

      <form
        onSubmit={handleCreate}
        className="grid gap-3 rounded-2xl border border-border bg-card p-5 sm:grid-cols-2 lg:grid-cols-5"
      >
        <div className="space-y-1">
          <label className="block text-xs font-medium">{ar ? "الاسم" : "Name"}</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="GitHub MCP"
            className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 text-sm"
          />
        </div>
        <div className="space-y-1 sm:col-span-2 lg:col-span-2">
          <label className="block text-xs font-medium">Endpoint URL</label>
          <input
            required
            type="url"
            dir="ltr"
            value={endpointUrl}
            onChange={(e) => setEndpointUrl(e.target.value)}
            placeholder="https://api.example.com/mcp"
            className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium">{ar ? "النوع / المصادقة" : "Type / Auth"}</label>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              aria-label="App type"
              value={appType}
              onChange={(e) => setAppType(e.target.value as "mcp" | "openapi")}
              className="min-h-[40px] rounded-lg border border-input bg-background px-2 text-xs"
            >
              <option value="mcp">MCP</option>
              <option value="openapi">OpenAPI</option>
            </select>
            <select
              aria-label="Auth type"
              value={authType}
              onChange={(e) => setAuthType(e.target.value)}
              className="min-h-[40px] rounded-lg border border-input bg-background px-2 text-xs"
            >
              <option value="api_key">API Key</option>
              <option value="oauth2">OAuth 2</option>
              <option value="none">None</option>
            </select>
          </div>
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={creating}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            <Plus className="size-3.5" />
            <span>{ar ? "نشر التطبيق" : "Publish"}</span>
          </button>
        </div>
      </form>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="divide-y divide-border md:hidden">
          {filtered.map((app) => (
            <div key={app.id} className="space-y-2.5 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{app.name}</p>
                  <p className="truncate text-start font-mono text-xs text-muted-foreground" dir="ltr">
                    {app.app_type} · {app.auth_type} · {app.tool_count} tools
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingDelete(app)}
                  aria-label={`Delete ${app.name}`}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-destructive hover:bg-destructive/10 sm:min-h-[36px] sm:min-w-[36px]"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <button
                  type="button"
                  onClick={() => void patchApp(app.id, { verified: !app.verified })}
                  className={`inline-flex min-h-[44px] items-center px-1 font-medium sm:min-h-0 ${app.verified ? "text-[#10a37f]" : "text-muted-foreground"}`}
                >
                  {app.verified ? (ar ? "موثق" : "Verified") : ar ? "غير موثق" : "Unverified"}
                </button>
                <button
                  type="button"
                  onClick={() => void patchApp(app.id, { is_public: !app.is_public })}
                  className="inline-flex min-h-[44px] items-center px-1 font-medium text-muted-foreground hover:text-foreground sm:min-h-0"
                >
                  {app.is_public ? (ar ? "عام" : "Public") : ar ? "مخفي" : "Hidden"}
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border text-xs font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3 text-start">{ar ? "التطبيق" : "App"}</th>
                <th className="px-4 py-3 text-start">{ar ? "النوع" : "Type"}</th>
                <th className="px-4 py-3 text-end">{ar ? "الأدوات" : "Tools"}</th>
                <th className="px-4 py-3 text-end">{ar ? "التثبيتات" : "Installs"}</th>
                <th className="px-4 py-3 text-start">{ar ? "التوثيق" : "Verification"}</th>
                <th className="px-4 py-3 text-start">{ar ? "الظهور" : "Visibility"}</th>
                <th className="px-5 py-3 text-end">{ar ? "حذف" : "Remove"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((app) => (
                <tr key={app.id} className="hover:bg-muted/40">
                  <td className="px-5 py-3">
                    <div className="font-medium text-foreground">{app.name}</div>
                    <div className="max-w-xs truncate font-mono text-xs text-muted-foreground" dir="ltr">
                      {app.endpoint_url}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {app.app_type} · {app.auth_type}
                  </td>
                  <td className="px-4 py-3 text-end font-mono tabular-nums">{app.tool_count}</td>
                  <td className="px-4 py-3 text-end font-mono tabular-nums">{app.downloads_count}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => void patchApp(app.id, { verified: !app.verified })}
                      className={`text-xs font-medium hover:underline ${
                        app.verified ? "text-[#10a37f]" : "text-muted-foreground"
                      }`}
                    >
                      {app.verified ? (ar ? "موثق" : "Verified") : ar ? "غير موثق" : "Unverified"}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => void patchApp(app.id, { is_public: !app.is_public })}
                      className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
                    >
                      {app.is_public ? (ar ? "عام" : "Public") : ar ? "مخفي" : "Hidden"}
                    </button>
                  </td>
                  <td className="px-5 py-3 text-end">
                    <button
                      type="button"
                      onClick={() => setPendingDelete(app)}
                      className="text-xs font-medium text-destructive hover:underline"
                    >
                      {ar ? "حذف" : "Delete"}
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-muted-foreground">
                    {ar ? "لا توجد تطبيقات." : "No marketplace apps found."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={ar ? "تأكيد حذف التطبيق" : "Remove marketplace app"}
        description={
          pendingDelete
            ? ar
              ? `هل تريد إزالة "${pendingDelete.name}" من متجر التطبيقات؟`
              : `Remove "${pendingDelete.name}" from the platform marketplace?`
            : ""
        }
        confirmLabel={ar ? "حذف التطبيق" : "Remove app"}
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        busy={confirmBusy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDeleteApp}
      />
    </div>
  );
}
