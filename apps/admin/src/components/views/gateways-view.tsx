"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { useAdmin } from "@/components/providers";
import type { AdminGatewayRow } from "@/lib/types";

export function GatewaysView() {
  const { ar } = useAdmin();
  const [gateways, setGateways] = useState<AdminGatewayRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/admin/gateways", { cache: "no-store" });
      if (res.ok) setGateways(await res.json());
    } catch {
      toast.error(ar ? "تعذّر تحميل البوابات" : "Failed to load gateways");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/v1/admin/gateways", { cache: "no-store" });
        if (!cancelled && res.ok) setGateways(await res.json());
      } catch {
        if (!cancelled) {
          toast.error(
            document.documentElement.lang === "ar"
              ? "تعذّر تحميل البوابات"
              : "Failed to load gateways",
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
    if (!q) return gateways;
    return gateways.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        g.slug.toLowerCase().includes(q) ||
        g.owner_email.toLowerCase().includes(q),
    );
  }, [gateways, search]);

  async function patchGateway(id: string, patch: Record<string, unknown>) {
    const res = await fetch(`/api/v1/admin/gateways/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.message || `HTTP ${res.status}`);
      return;
    }
    toast.success(ar ? "تم تحديث سياسة البوابة" : "Gateway policy updated");
    await load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "بحث في البوابات أو المالكين..." : "Search gateways or owners..."}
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

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="divide-y divide-border md:hidden">
          {filtered.map((g) => (
            <div key={g.id} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{g.name}</p>
                  <p className="truncate text-start text-xs text-muted-foreground" dir="ltr">
                    {g.owner_email} · {g.upstreams_count} upstreams · {g.rate_limit_per_min}/min
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void patchGateway(g.id, { enabled: !g.enabled })}
                  className={`inline-flex min-h-[44px] shrink-0 items-center px-1 text-xs font-medium sm:min-h-[36px] ${
                    g.enabled ? "text-[#10a37f]" : "text-destructive"
                  }`}
                >
                  {g.enabled ? (ar ? "مفعّلة" : "Enabled") : ar ? "معطّلة" : "Disabled"}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label={`Policy for ${g.name}`}
                  value={g.default_policy}
                  onChange={(e) => void patchGateway(g.id, { default_policy: e.target.value })}
                  className="min-h-[44px] rounded-lg border border-input bg-background px-2.5 text-xs"
                >
                  <option value="allow">allow</option>
                  <option value="deny">deny</option>
                  <option value="require_approval">require_approval</option>
                </select>
                <button
                  type="button"
                  onClick={() => void patchGateway(g.id, { firewall_enabled: !g.firewall_enabled })}
                  className="min-h-[44px] rounded-lg border border-border text-xs font-medium text-foreground hover:bg-muted"
                >
                  {g.firewall_enabled
                    ? ar
                      ? "جدار الحماية: مفعل"
                      : "Firewall: On"
                    : ar
                      ? "جدار الحماية: معطل"
                      : "Firewall: Off"}
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border text-xs font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3 text-start">{ar ? "البوابة" : "Gateway"}</th>
                <th className="px-4 py-3 text-start">{ar ? "المالك" : "Owner"}</th>
                <th className="px-4 py-3 text-start">{ar ? "السياسة" : "Default policy"}</th>
                <th className="px-4 py-3 text-end">{ar ? "الخوادم" : "Upstreams"}</th>
                <th className="px-4 py-3 text-end">{ar ? "الحد/دقيقة" : "Rate/min"}</th>
                <th className="px-4 py-3 text-start">{ar ? "جدار الحماية" : "Firewall"}</th>
                <th className="px-5 py-3 text-start">{ar ? "الحالة" : "Status"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((g) => (
                <tr key={g.id} className="hover:bg-muted/40">
                  <td className="px-5 py-3">
                    <div className="font-medium text-foreground">{g.name}</div>
                    <div className="text-start font-mono text-xs text-muted-foreground" dir="ltr">
                      /{g.slug}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-start text-xs text-muted-foreground" dir="ltr">
                    {g.owner_email}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Policy for ${g.name}`}
                      value={g.default_policy}
                      onChange={(e) => void patchGateway(g.id, { default_policy: e.target.value })}
                      className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                    >
                      <option value="allow">allow</option>
                      <option value="deny">deny</option>
                      <option value="require_approval">require_approval</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 text-end font-mono tabular-nums">{g.upstreams_count}</td>
                  <td className="px-4 py-3 text-end font-mono tabular-nums">{g.rate_limit_per_min}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => void patchGateway(g.id, { firewall_enabled: !g.firewall_enabled })}
                      className={`text-xs font-medium hover:underline ${
                        g.firewall_enabled ? "text-[#10a37f]" : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {g.firewall_enabled ? (ar ? "مفعّل" : "On") : ar ? "معطّل" : "Off"}
                    </button>
                  </td>
                  <td className="px-5 py-3">
                    <button
                      type="button"
                      onClick={() => void patchGateway(g.id, { enabled: !g.enabled })}
                      className={`text-xs font-medium hover:underline ${
                        g.enabled ? "text-[#10a37f]" : "text-destructive"
                      }`}
                    >
                      {g.enabled ? (ar ? "مفعّلة" : "Enabled") : ar ? "معطّلة" : "Disabled"}
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-muted-foreground">
                    {ar ? "لا توجد بوابات." : "No gateways found."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
