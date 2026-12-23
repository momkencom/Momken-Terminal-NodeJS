"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAdmin } from "@/components/providers";
import {
  formatCurrencyCents,
  formatDateTime,
  formatLatencyMs,
  formatUptime,
} from "@/lib/format";
import type { AdminOperationsOverview, AdminOverview } from "@/lib/types";

export function OverviewView() {
  const { ar, systemStatus, liveOverview, streamState, reconnectStream } = useAdmin();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [ops, setOps] = useState<AdminOperationsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, opsRes] = await Promise.all([
        fetch("/api/v1/admin/overview", { cache: "no-store" }),
        fetch("/api/v1/admin/operations", { cache: "no-store" }),
      ]);
      if (!ovRes.ok) throw new Error(`HTTP ${ovRes.status}`);
      setOverview((await ovRes.json()) as AdminOverview);
      if (opsRes.ok) setOps((await opsRes.json()) as AdminOperationsOverview);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : ar
            ? "تعذّر تحميل بيانات المنصة"
            : "Failed to load platform overview",
      );
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [ovRes, opsRes] = await Promise.all([
          fetch("/api/v1/admin/overview", { cache: "no-store" }),
          fetch("/api/v1/admin/operations", { cache: "no-store" }),
        ]);
        if (!ovRes.ok) throw new Error(`HTTP ${ovRes.status}`);
        const ovData = (await ovRes.json()) as AdminOverview;
        if (!cancelled) setOverview(ovData);
        if (opsRes.ok) {
          const opsData = (await opsRes.json()) as AdminOperationsOverview;
          if (!cancelled) setOps(opsData);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : document.documentElement.lang === "ar"
                ? "تعذّر تحميل بيانات المنصة"
                : "Failed to load platform overview",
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

  const data = liveOverview ?? overview;

  const activeAlerts = (ops?.alerts ?? []).filter((a) => a.status === "active").slice(0, 5);
  const recentJobs = (ops?.jobs ?? []).slice(0, 5);

  const streamLabel =
    streamState.status === "connected"
      ? ar
        ? "البث المباشر متصل"
        : "Live stream connected"
      : streamState.status === "reconnecting"
        ? ar
          ? `إعادة الاتصال (#${streamState.attempt})`
          : `Reconnecting (#${streamState.attempt})`
        : streamState.status === "paused"
          ? ar
            ? "متوقف مؤقتاً (غير متصل)"
            : "Paused (offline)"
          : ar
            ? "جارٍ الاتصال..."
            : "Connecting...";

  const dbLabel = systemStatus
    ? `${systemStatus.database.engine === "postgres" ? "PostgreSQL" : "SQLite"} · ${
        systemStatus.database.status === "connected"
          ? formatLatencyMs(systemStatus.database.latency_ms)
          : ar
            ? "خطأ"
            : "Error"
      }`
    : "—";

  const redisLabel = systemStatus
    ? systemStatus.redis.status === "connected"
      ? `Redis · ${formatLatencyMs(systemStatus.redis.latency_ms)}`
      : systemStatus.redis.status === "not_configured"
        ? ar
          ? "Redis · غير مهيأ"
          : "Redis · Not configured"
        : ar
          ? "Redis · غير متصل"
          : "Redis · Error"
    : "—";

  return (
    <div className="space-y-6">
      {/* Header summary row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            {ar ? "حالة المنصة والعمليات" : "Platform health & operations"}
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`size-1.5 rounded-full ${
                  streamState.status === "connected"
                    ? "bg-[#10a37f]"
                    : streamState.status === "reconnecting"
                      ? "bg-amber-500"
                      : "bg-muted-foreground/50"
                }`}
                aria-hidden="true"
              />
              <span>{streamLabel}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums" dir="ltr">
              {dbLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums" dir="ltr">
              {redisLabel}
            </span>
            {systemStatus && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {formatUptime(systemStatus.uptime_seconds, ar ? "ar" : "en")}
                </span>
              </>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (streamState.status !== "connected") reconnectStream();
            void load();
          }}
          disabled={loading}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 self-start rounded-lg border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60 sm:self-auto"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{ar ? "تحديث" : "Refresh"}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Primary KPI Grid */}
      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[
          {
            label: ar ? "إجمالي المستخدمين" : "Total users",
            value: data ? `${data.users_active} / ${data.users_total}` : "—",
            meta: data
              ? `${data.admins_count} ${ar ? "مشرف" : "admins"}`
              : ar
                ? "جارٍ التحميل"
                : "Loading",
            href: "/users",
          },
          {
            label: ar ? "الإيراد الشهري التقديري" : "Estimated MRR",
            value: data ? formatCurrencyCents(data.estimated_mrr_cents) : "—",
            meta: data
              ? `${data.plans_count} ${ar ? "باقات" : "plans"}`
              : "",
            href: "/plans",
          },
          {
            label: ar ? "الوكلاء / الأجهزة" : "Online agents",
            value: data ? `${data.agents_online} / ${data.devices_total}` : "—",
            meta: data
              ? `${data.active_alerts} ${ar ? "تنبيهات نشطة" : "active alerts"}`
              : "",
            href: "/fleet",
          },
          {
            label: ar ? "استدعاءات MCP (24س)" : "Gateway calls (24h)",
            value: data ? String(data.gateway_calls_24h) : "—",
            meta: data
              ? `${data.firewall_blocks_24h} ${ar ? "محظور" : "blocked"}`
              : "",
            href: "/gateways",
          },
        ].map((item) => (
          <Link
            key={item.label}
            href={item.href}
            className="rounded-2xl border border-border bg-card p-4 transition-colors hover:bg-muted/40 sm:p-5"
          >
            <p className="truncate text-xs text-muted-foreground">{item.label}</p>
            <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-foreground">
              <span className="inline-block" dir="ltr">{item.value}</span>
            </p>
            {item.meta && (
              <p className="mt-1 truncate text-xs text-muted-foreground">{item.meta}</p>
            )}
          </Link>
        ))}
      </section>

      {/* Secondary operational metrics */}
      <section className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-border py-4 sm:grid-cols-4 lg:grid-cols-6">
        {[
          { label: ar ? "المهام الجارية" : "Running jobs", value: data?.running_jobs ?? 0 },
          { label: ar ? "الموافقات المعلقة" : "Pending approvals", value: data?.pending_approvals ?? 0 },
          { label: ar ? "الدوائر المفتوحة" : "Open circuits", value: data?.circuits_open ?? 0 },
          {
            label: ar ? "مزودو OAuth" : "OAuth ready",
            value: `${data?.oauth_providers_configured ?? 0}/${data?.oauth_providers_total ?? 0}`,
          },
          { label: ar ? "حسابات مرتبطة" : "Connections", value: data?.connections_active ?? 0 },
          { label: ar ? "تطبيقات المتجر" : "Marketplace", value: data?.marketplace_apps_total ?? 0 },
        ].map((metric) => (
          <div key={metric.label}>
            <p className="text-xs text-muted-foreground">{metric.label}</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
              <span className="inline-block" dir="ltr">{data ? metric.value : "—"}</span>
            </p>
          </div>
        ))}
      </section>

      {/* Charts */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-foreground">
              {ar ? "حركة بوابة MCP خلال 7 أيام" : "7-day MCP gateway traffic"}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {ar
                ? "إجمالي الطلبات مقابل المحظورة من سجل البوابة"
                : "Total requests vs firewall blocks from audit logs"}
            </p>
          </div>
          <div className="h-56 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data?.usage_series ?? []}
                margin={{ top: 6, right: 6, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  stroke="var(--border)"
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  stroke="var(--border)"
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--popover)",
                    borderColor: "var(--border)",
                    color: "var(--popover-foreground)",
                    borderRadius: "10px",
                    fontSize: "12px",
                  }}
                />
                <Bar
                  dataKey="calls"
                  name={ar ? "الطلبات" : "Calls"}
                  fill="var(--chart-1)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={32}
                />
                <Bar
                  dataKey="blocked"
                  name={ar ? "محظور" : "Blocked"}
                  fill="var(--chart-2)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={32}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-foreground">
              {ar ? "توزيع المشتركين حسب الباقة" : "Subscribers by plan"}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {ar
                ? "عدد الحسابات النشطة المربوطة بكل باقة"
                : "Active accounts assigned to each subscription plan"}
            </p>
          </div>
          <div className="h-56 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data?.plan_distribution ?? []}
                margin={{ top: 6, right: 6, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  stroke="var(--border)"
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  stroke="var(--border)"
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--popover)",
                    borderColor: "var(--border)",
                    color: "var(--popover-foreground)",
                    borderRadius: "10px",
                    fontSize: "12px",
                  }}
                />
                <Bar
                  dataKey="subscribers"
                  name={ar ? "المشتركون" : "Subscribers"}
                  fill="var(--chart-2)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={44}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Operational snapshot lists */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <h3 className="text-sm font-semibold text-foreground">
              {ar ? "التنبيهات النشطة" : "Active resource alerts"}
            </h3>
            <Link
              href="/fleet"
              className="inline-flex min-h-[44px] items-center text-xs font-medium text-muted-foreground hover:text-foreground sm:min-h-0"
            >
              {ar ? "عرض الكل" : "View all"}
            </Link>
          </div>
          {activeAlerts.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-muted-foreground">
              {ar ? "لا توجد تنبيهات نشطة حالياً." : "No active resource alerts."}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {activeAlerts.map((alert) => (
                <li key={alert.id} className="flex items-start justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {alert.host_name} · {alert.metric}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {alert.message}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p
                      className={`text-xs font-medium ${
                        alert.severity === "critical"
                          ? "text-destructive"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {alert.severity}
                    </p>
                    <p className="mt-0.5 text-end font-mono text-[11px] tabular-nums text-muted-foreground" dir="ltr">
                      {alert.value} / {alert.threshold}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <h3 className="text-sm font-semibold text-foreground">
              {ar ? "أحدث المهام عن بُعد" : "Recent background jobs"}
            </h3>
            <Link
              href="/fleet"
              className="inline-flex min-h-[44px] items-center text-xs font-medium text-muted-foreground hover:text-foreground sm:min-h-0"
            >
              {ar ? "عرض الكل" : "View all"}
            </Link>
          </div>
          {recentJobs.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-muted-foreground">
              {ar ? "لا توجد مهام مسجلة حالياً." : "No background jobs recorded."}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {recentJobs.map((job) => (
                <li key={job.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {job.host_name}
                    </p>
                    <p className="mt-0.5 truncate text-start text-xs text-muted-foreground" dir="ltr">
                      {job.owner_email} · {formatDateTime(job.started_at, ar ? "ar" : "en")}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p
                      className={`text-xs font-medium ${
                        job.status === "failed"
                          ? "text-destructive"
                          : job.status === "running"
                            ? "text-[#10a37f]"
                            : "text-muted-foreground"
                      }`}
                    >
                      {job.status}
                    </p>
                    <p className="mt-0.5 text-end font-mono text-[11px] tabular-nums text-muted-foreground" dir="ltr">
                      exit {job.exit_code}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
