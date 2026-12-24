"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useAdmin } from "@/components/providers";
import type { AdminGatewayRow, AdminGatewayUpstreamRow } from "@/lib/types";

export function GatewaysView() {
  const { ar } = useAdmin();
  const [gateways, setGateways] = useState<AdminGatewayRow[]>([]);
  const [upstreams, setUpstreams] = useState<AdminGatewayUpstreamRow[]>([]);
  const [circuitFilter, setCircuitFilter] = useState<"open" | "all">("all");
  const [pendingReset, setPendingReset] = useState<AdminGatewayUpstreamRow | null>(null);
  const [resetting, setResetting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [gwRes, upRes] = await Promise.all([
        fetch("/api/v1/admin/gateways", { cache: "no-store" }),
        fetch("/api/v1/admin/gateways/upstreams", { cache: "no-store" }),
      ]);
      if (gwRes.ok) setGateways(await gwRes.json());
      if (upRes.ok) {
        const rows = (await upRes.json()) as AdminGatewayUpstreamRow[];
        setUpstreams(rows);
        setCircuitFilter((prev) => {
          if (prev === "open" && !rows.some((r) => r.circuit_state === "open")) return "all";
          return prev;
        });
      }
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
        const [gwRes, upRes] = await Promise.all([
          fetch("/api/v1/admin/gateways", { cache: "no-store" }),
          fetch("/api/v1/admin/gateways/upstreams", { cache: "no-store" }),
        ]);
        if (!cancelled && gwRes.ok) setGateways(await gwRes.json());
        if (!cancelled && upRes.ok) {
          const rows = (await upRes.json()) as AdminGatewayUpstreamRow[];
          setUpstreams(rows);
          if (rows.some((r) => r.circuit_state === "open")) {
            setCircuitFilter("open");
          }
        }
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

  const openCircuitCount = useMemo(
    () => upstreams.filter((u) => u.circuit_state === "open").length,
    [upstreams],
  );

  const filteredUpstreams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return upstreams.filter((u) => {
      if (circuitFilter === "open" && u.circuit_state !== "open") return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.slug.toLowerCase().includes(q) ||
        u.owner_email.toLowerCase().includes(q)
      );
    });
  }, [upstreams, circuitFilter, search]);

  async function confirmResetCircuit() {
    if (!pendingReset) return;
    setResetting(true);
    try {
      const res = await fetch(`/api/v1/admin/gateways/upstreams/${pendingReset.id}/reset-circuit`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || `HTTP ${res.status}`);
        return;
      }
      toast.success(
        ar
          ? `تمت إعادة ضبط قاطع الدائرة للخادم ${pendingReset.name}`
          : `Circuit breaker reset for ${pendingReset.name}`,
      );
      setPendingReset(null);
      await load();
    } catch {
      toast.error(ar ? "تعذّر إعادة ضبط قاطع الدائرة" : "Failed to reset circuit breaker");
    } finally {
      setResetting(false);
    }
  }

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

      {/* Upstream Circuit Breakers Triage */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-col gap-3 border-b border-border px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">
              {ar ? "قواطع دائرة الخوادم المتصلة" : "Upstream Circuit Breakers"}
            </h2>
            <p className="text-xs text-muted-foreground tabular-nums">
              {openCircuitCount > 0
                ? ar
                  ? `${openCircuitCount} قاطع مفتوح يحتاج مراجعة`
                  : `${openCircuitCount} open circuit(s) requiring triage`
                : ar
                  ? "جميع قواطع الدائرة مغلقة وسليمة"
                  : "All upstream circuits are closed and healthy"}
            </p>
          </div>
          <div className="inline-flex shrink-0 rounded-lg border border-border bg-muted/40 p-0.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setCircuitFilter("open")}
              className={`min-h-[40px] whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors sm:min-h-[30px] ${
                circuitFilter === "open"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {ar ? `مفتوحة (${openCircuitCount})` : `Tripped (${openCircuitCount})`}
            </button>
            <button
              type="button"
              onClick={() => setCircuitFilter("all")}
              className={`min-h-[40px] whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors sm:min-h-[30px] ${
                circuitFilter === "all"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {ar ? `الكل (${upstreams.length})` : `All (${upstreams.length})`}
            </button>
          </div>
        </div>

        <div className="divide-y divide-border md:hidden">
          {filteredUpstreams.map((u) => {
            const isOpen = u.circuit_state === "open";
            const canReset = isOpen || u.consecutive_failures > 0;
            return (
              <div key={u.id} className="space-y-2.5 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{u.name}</p>
                    <p className="truncate text-start font-mono text-xs text-muted-foreground" dir="ltr">
                      {u.slug} · {u.owner_email}
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium tabular-nums ${
                      isOpen
                        ? "text-destructive"
                        : u.consecutive_failures > 0
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-[#10a37f]"
                    }`}
                  >
                    <span
                      className={`size-2 rounded-full ${
                        isOpen
                          ? "bg-destructive"
                          : u.consecutive_failures > 0
                            ? "bg-amber-500"
                            : "bg-[#10a37f]"
                      }`}
                    />
                    {isOpen ? (ar ? "مفتوح" : "Tripped") : u.consecutive_failures > 0 ? (ar ? "متدهور" : "Degraded") : ar ? "سليم" : "Healthy"}
                  </span>
                </div>
                <p className="font-mono text-xs text-muted-foreground tabular-nums" dir="ltr">
                  Failures: {u.consecutive_failures}/{u.circuit_breaker_threshold}
                  {u.gateways.length > 0 ? ` · ${u.gateways.map((g) => g.slug).join(", ")}` : ""}
                </p>
                {u.last_error && (
                  <p className="truncate text-xs text-destructive" dir="ltr" title={u.last_error}>
                    {u.last_error}
                  </p>
                )}
                {canReset && (
                  <button
                    type="button"
                    onClick={() => setPendingReset(u)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20"
                  >
                    <RotateCcw className="size-3.5" />
                    <span>{ar ? "إعادة ضبط القاطع" : "Reset circuit"}</span>
                  </button>
                )}
              </div>
            );
          })}
          {!loading && filteredUpstreams.length === 0 && (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground">
              {circuitFilter === "open"
                ? ar
                  ? "لا توجد قواطع دائرة مفتوحة حالياً."
                  : "No tripped circuit breakers right now."
                : ar
                  ? "لا توجد خوادم متصلة مطابقة."
                  : "No matching upstream servers."}
            </p>
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border text-xs font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3 text-start">{ar ? "الخادم" : "Upstream"}</th>
                <th className="px-4 py-3 text-start">{ar ? "المالك" : "Owner"}</th>
                <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Circuit"}</th>
                <th className="px-4 py-3 text-end">{ar ? "الإخفاقات" : "Failures"}</th>
                <th className="px-4 py-3 text-start">{ar ? "آخر خطأ" : "Last error"}</th>
                <th className="px-5 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredUpstreams.map((u) => {
                const isOpen = u.circuit_state === "open";
                const canReset = isOpen || u.consecutive_failures > 0;
                return (
                  <tr key={u.id} className="hover:bg-muted/40">
                    <td className="px-5 py-3">
                      <div className="font-medium text-foreground">{u.name}</div>
                      <div className="text-start font-mono text-xs text-muted-foreground" dir="ltr">
                        {u.slug} · {u.transport}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-start text-xs text-muted-foreground" dir="ltr">
                      {u.owner_email}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                          isOpen
                            ? "text-destructive"
                            : u.consecutive_failures > 0
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-[#10a37f]"
                        }`}
                      >
                        <span
                          className={`size-2 rounded-full ${
                            isOpen
                              ? "bg-destructive"
                              : u.consecutive_failures > 0
                                ? "bg-amber-500"
                                : "bg-[#10a37f]"
                          }`}
                        />
                        {isOpen ? (ar ? "مفتوح" : "Tripped") : u.consecutive_failures > 0 ? (ar ? "متدهور" : "Degraded") : ar ? "سليم" : "Healthy"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums" dir="ltr">
                      {u.consecutive_failures}/{u.circuit_breaker_threshold}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-start font-mono text-xs text-muted-foreground" dir="ltr" title={u.last_error}>
                      {u.last_error || "—"}
                    </td>
                    <td className="px-5 py-3 text-end">
                      {canReset ? (
                        <button
                          type="button"
                          onClick={() => setPendingReset(u)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20"
                        >
                          <RotateCcw className="size-3.5" />
                          <span>{ar ? "إعادة ضبط القاطع" : "Reset circuit"}</span>
                        </button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!loading && filteredUpstreams.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-muted-foreground">
                    {circuitFilter === "open"
                      ? ar
                        ? "لا توجد قواطع دائرة مفتوحة حالياً."
                        : "No tripped circuit breakers right now."
                      : ar
                        ? "لا توجد خوادم متصلة مطابقة."
                        : "No matching upstream servers."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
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

      <ConfirmDialog
        open={pendingReset !== null}
        title={ar ? "إعادة ضبط قاطع الدائرة؟" : "Reset circuit breaker state?"}
        description={
          pendingReset
            ? ar
              ? `سيتم مسح عداد الإخفاقات (${pendingReset.consecutive_failures}/${pendingReset.circuit_breaker_threshold}) وإعادة فتح حركة المرور فوراً نحو الخادم "${pendingReset.name}".`
              : `This clears consecutive failure counts (${pendingReset.consecutive_failures}/${pendingReset.circuit_breaker_threshold}) and immediately resumes routing traffic to "${pendingReset.name}".`
            : ""
        }
        confirmLabel={
          resetting
            ? ar
              ? "جارٍ إعادة الضبط…"
              : "Resetting…"
            : ar
              ? "إعادة ضبط القاطع"
              : "Reset circuit"
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        destructive
        busy={resetting}
        onConfirm={confirmResetCircuit}
        onCancel={() => {
          if (!resetting) setPendingReset(null);
        }}
      />
    </div>
  );
}
