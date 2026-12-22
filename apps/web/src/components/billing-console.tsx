"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  CreditCard,
  Link2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/preferences";

interface QuotaItem {
  allowed: boolean;
  resource: string;
  current: number;
  limit: number;
  remaining: number;
  percent: number;
}

interface BillingSummary {
  plan: {
    plan_id: string;
    plan_slug: string;
    plan_name: string;
    plan_description: string;
    monthly_price_cents: number;
    subscription_status: string;
    max_devices: number;
    max_gateways: number;
    max_upstreams: number;
    max_calls_per_min: number;
  };
  usage: {
    devices: number;
    gateways: number;
    upstreams: number;
    calls_per_min: number;
    calls_24h: number;
  };
  quotas: {
    devices: QuotaItem;
    gateways: QuotaItem;
    upstreams: QuotaItem;
    calls_per_min: QuotaItem;
  };
  usage_series: Array<{ date: string; label: string; calls: number; blocked: number }>;
  needs_upgrade: boolean;
}

interface PlanOption {
  id: string;
  slug: string;
  name: string;
  description: string;
  monthly_price_cents: number;
  max_devices: number;
  max_gateways: number;
  max_upstreams: number;
  max_calls_per_min: number;
}

interface ConnectedAccountRow {
  id: string;
  app_id: string;
  app_name: string;
  app_slug: string;
  provider_key: string;
  provider_kind: string;
  external_account_label: string;
  scopes: string[];
  status: string;
  expires_at: string | null;
  last_error: string;
  is_bound: boolean;
  bound_gateway_name: string | null;
  bound_gateway_slug: string | null;
  updated_at: string;
}

export function BillingConsole() {
  const { locale } = useLocale();
  const ar = locale === "ar";

  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [connections, setConnections] = useState<ConnectedAccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [requestingPlanId, setRequestingPlanId] = useState<string | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sumRes, plansRes, connRes] = await Promise.all([
        fetch("/api/v1/billing/summary", { cache: "no-store" }),
        fetch("/api/v1/billing/plans", { cache: "no-store" }),
        fetch("/api/v1/billing/connections", { cache: "no-store" }),
      ]);
      if (sumRes.ok) setSummary(await sumRes.json());
      if (plansRes.ok) setPlans(await plansRes.json());
      if (connRes.ok) {
        const data = (await connRes.json()) as { connections?: ConnectedAccountRow[] };
        setConnections(data.connections ?? []);
      }
    } catch {
      toast.error(ar ? "تعذر تحميل بيانات الباقة والاستهلاك" : "Failed to load billing summary");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [sumRes, plansRes, connRes] = await Promise.all([
          fetch("/api/v1/billing/summary", { cache: "no-store" }),
          fetch("/api/v1/billing/plans", { cache: "no-store" }),
          fetch("/api/v1/billing/connections", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        const [sumData, plansData, connData] = await Promise.all([
          sumRes.ok ? sumRes.json() : null,
          plansRes.ok ? plansRes.json() : [],
          connRes.ok ? connRes.json() : { connections: [] },
        ]);
        if (cancelled) return;
        if (sumData) setSummary(sumData);
        if (Array.isArray(plansData)) setPlans(plansData);
        setConnections((connData as { connections?: ConnectedAccountRow[] }).connections ?? []);
      } catch {
        if (!cancelled) {
          toast.error(ar ? "تعذر تحميل بيانات الباقة والاستهلاك" : "Failed to load billing summary");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ar]);

  async function handleRequestUpgrade(plan: PlanOption) {
    setRequestingPlanId(plan.id);
    try {
      const res = await fetch("/api/v1/billing/request-upgrade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_id: plan.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || `HTTP ${res.status}`);
        return;
      }
      toast.success(
        ar
          ? `تم إرسال طلب الترقية إلى باقة ${plan.name} للمراجعة الإدارية`
          : `Upgrade request for ${plan.name} submitted for admin review`,
      );
    } finally {
      setRequestingPlanId(null);
    }
  }

  async function handleDisconnect(conn: ConnectedAccountRow) {
    setDisconnectingId(conn.id);
    try {
      const res = await fetch(
        `/api/v1/marketplace/apps/${encodeURIComponent(conn.app_id)}/connections/${encodeURIComponent(conn.id)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        toast.error(json?.message || `HTTP ${res.status}`);
        return;
      }
      toast.success(
        ar
          ? `تم إلغاء ربط حساب ${conn.app_name}`
          : `Disconnected ${conn.app_name} account`,
      );
      await loadAll();
    } finally {
      setDisconnectingId(null);
    }
  }

  const quotaCards: Array<{ key: keyof BillingSummary["quotas"]; label: string; unit: string }> = [
    { key: "devices", label: ar ? "الأجهزة المتصلة" : "Managed devices", unit: ar ? "جهاز" : "devices" },
    { key: "gateways", label: ar ? "بوابات MCP" : "MCP gateways", unit: ar ? "بوابة" : "gateways" },
    { key: "upstreams", label: ar ? "الخوادم والتطبيقات المربوطة" : "External upstreams", unit: ar ? "خادم" : "upstreams" },
    { key: "calls_per_min", label: ar ? "الاستدعاءات / دقيقة" : "Calls per minute", unit: ar ? "طلب/د" : "req/min" },
  ];

  const activePlan = summary?.plan;

  return (
    <div className="space-y-6">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-6">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{ar ? "الاشتراك النشط" : "Active subscription"}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-[#10a37f]">
              <span className="size-1.5 rounded-full bg-[#10a37f]" aria-hidden="true" />
              {activePlan?.subscription_status ?? "active"}
            </span>
            <span aria-hidden>·</span>
            <span className="font-mono tabular-nums" dir="ltr">
              {summary?.usage.calls_24h ?? 0} {ar ? "استدعاء خلال 24 ساعة" : "calls (24h)"}
            </span>
          </div>
          <h2 className="text-2xl font-semibold tracking-tight">
            {activePlan?.plan_name ?? (ar ? "جارٍ التحميل..." : "Loading...")}
            {activePlan && (
              <span className="ms-3 font-mono text-base font-normal tabular-nums text-muted-foreground" dir="ltr">
                ${(activePlan.monthly_price_cents / 100).toFixed(0)}/mo
              </span>
            )}
          </h2>
          <p className="text-sm text-muted-foreground" dir="auto">
            {activePlan?.plan_description ?? ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" className="min-h-10 sm:min-h-8" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            {ar ? "تحديث" : "Refresh"}
          </Button>
          <Link
            href="/marketplace"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-xs font-medium text-background transition-colors hover:bg-foreground/90 sm:min-h-8"
          >
            {ar ? "تصفح المتجر" : "Browse Marketplace"}
            <ArrowUpRight className="size-3.5" />
          </Link>
        </div>
      </div>

      {/* Upgrade warning banner if >= 80% on any quota */}
      {summary?.needs_upgrade && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="size-4 shrink-0" />
            <span>
              {ar
                ? "اقتربت من حد الباقة الحالية أو بلغته. قم بالترقية لتجنب إيقاف إضافة أجهزة أو بوابات جديدة."
                : "You are close to or at a plan quota limit. Upgrade below to avoid hard blocks on new devices, gateways, or MCP traffic."}
            </span>
          </div>
          <a href="#available-plans" className="text-xs font-semibold underline underline-offset-4">
            {ar ? "عرض الباقات" : "View plans"}
          </a>
        </div>
      )}

      {/* Quota progress cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {quotaCards.map((item) => {
          const q = summary?.quotas[item.key];
          const pct = q?.percent ?? 0;
          const isWarn = pct >= 80;
          const isFull = pct >= 100;
          return (
            <div key={item.key} className="space-y-3 rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{item.label}</span>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    isFull
                      ? "text-destructive font-semibold"
                      : isWarn
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-muted-foreground"
                  }`}
                >
                  {pct}%
                </span>
              </div>
              <div className="font-mono text-2xl font-semibold tabular-nums" dir="ltr">
                {q?.current ?? 0}
                <span className="text-sm font-normal text-muted-foreground"> / {q?.limit ?? 0}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full transition-all ${
                    isFull
                      ? "bg-destructive"
                      : isWarn
                        ? "bg-amber-500"
                        : "bg-foreground"
                  }`}
                  style={{ width: `${Math.min(100, pct)}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {q?.allowed === false
                  ? ar
                    ? "تم بلوغ الحد الأقصى — الترقية مطلوبة"
                    : "Limit reached — upgrade required"
                  : ar
                    ? `متبقي ${q?.remaining ?? 0} ${item.unit}`
                    : `${q?.remaining ?? 0} remaining`}
              </p>
            </div>
          );
        })}
      </div>

      {/* 7-day MCP traffic chart (real data from audit logs) */}
      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold">
              {ar ? "حركة استدعاءات بوابة MCP (آخر 7 أيام)" : "MCP Gateway traffic (last 7 days)"}
            </h3>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "إجمالي الطلبات مقارنة بالطلبات المحظورة أو المتجاوزة لحد السرعة."
                : "Total routed calls compared against policy blocks, firewall denies, and rate limits."}
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-xs bg-foreground" />
              {ar ? "إجمالي الاستدعاءات" : "Total calls"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-xs bg-amber-500" />
              {ar ? "محظور / محدود" : "Blocked / limited"}
            </span>
          </div>
        </div>
        <div className="h-60 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={summary?.usage_series ?? []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} stroke="var(--border)" />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} stroke="var(--border)" />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--card)",
                  borderColor: "var(--border)",
                  color: "var(--foreground)",
                  borderRadius: "8px",
                  fontSize: "12px",
                }}
              />
              <Bar dataKey="calls" name={ar ? "إجمالي الاستدعاءات" : "Total calls"} fill="var(--chart-1)" radius={[6, 6, 0, 0]} maxBarSize={36} />
              <Bar dataKey="blocked" name={ar ? "محظور / محدود" : "Blocked / limited"} fill="var(--chart-2)" radius={[6, 6, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Connected Official OAuth Accounts */}
      <div className="rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Link2 className="size-4 text-muted-foreground" />
            <div>
              <h3 className="text-base font-semibold">
                {ar ? "الحسابات الرسمية المرتبطة (OAuth)" : "Connected Official OAuth Accounts"}
              </h3>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "جميع حسابات التطبيقات الرسمية المربوطة بحسابك وحالة صلاحيتها."
                  : "Manage every official provider account linked via platform-managed OAuth."}
              </p>
            </div>
          </div>
          <Link
            href="/marketplace"
            className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
          >
            {ar ? "ربط حساب جديد" : "Connect another app"}
          </Link>
        </div>

        {/* Mobile cards */}
        <div className="divide-y divide-border md:hidden">
          {connections.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              {ar
                ? "لا توجد حسابات OAuth مرتبطة بعد. افتح متجر التطبيقات لتثبيت وربط GitHub أو Slack أو Notion أو Google."
                : "No official OAuth accounts connected yet. Open Marketplace to install and connect GitHub, Slack, Notion, or Google."}
            </div>
          ) : (
            connections.map((c) => (
              <div key={c.id} className="space-y-2.5 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">{c.app_name}</div>
                    <div className="truncate text-xs text-muted-foreground" dir="ltr">
                      {c.external_account_label || c.provider_key}
                    </div>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${
                      c.status === "active"
                        ? "text-[#10a37f]"
                        : "text-amber-600 dark:text-amber-400"
                    }`}
                  >
                    {c.status === "active" ? (
                      <CheckCircle2 className="size-3.5" />
                    ) : (
                      <AlertTriangle className="size-3.5" />
                    )}
                    {c.status === "active"
                      ? ar
                        ? "نشط"
                        : "Active"
                      : ar
                        ? "يحتاج إعادة ربط"
                        : "Needs re-auth"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span>
                    {c.is_bound && c.bound_gateway_name
                      ? `${c.bound_gateway_name} (/${c.bound_gateway_slug})`
                      : ar
                        ? "غير مربوط"
                        : "Unbound"}
                  </span>
                  {c.scopes.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate font-mono" dir="ltr">
                        {c.scopes.join(" ")}
                      </span>
                    </>
                  )}
                </div>
                {c.last_error && (
                  <p className="truncate text-[11px] text-destructive" dir="ltr">
                    {c.last_error}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2 pt-1">
                  {c.status !== "active" && (
                    <Link
                      href="/marketplace"
                      className="inline-flex min-h-10 items-center px-2 text-xs font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {ar ? "إعادة الربط" : "Reconnect"}
                    </Link>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disconnectingId === c.id}
                    onClick={() => void handleDisconnect(c)}
                    className="min-h-10 text-xs text-destructive hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                    {ar ? "فصل" : "Disconnect"}
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th className="px-5 py-3 text-start">{ar ? "التطبيق والحساب" : "App · Account"}</th>
                <th className="px-5 py-3 text-start">{ar ? "الحالة" : "Status"}</th>
                <th className="px-5 py-3 text-start">{ar ? "النطاقات" : "Scopes"}</th>
                <th className="px-5 py-3 text-start">{ar ? "البوابة المربوطة" : "Gateway"}</th>
                <th className="px-5 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {connections.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-xs text-muted-foreground">
                    {ar
                      ? "لا توجد حسابات OAuth مرتبطة بعد. افتح متجر التطبيقات لتثبيت وربط GitHub أو Slack أو Notion أو Google."
                      : "No official OAuth accounts connected yet. Open Marketplace to install and connect GitHub, Slack, Notion, or Google."}
                  </td>
                </tr>
              ) : (
                connections.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/40">
                    <td className="px-5 py-3">
                      <div className="font-medium">{c.app_name}</div>
                      <div className="text-xs text-muted-foreground" dir="ltr">
                        {c.external_account_label || c.provider_key}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-xs">
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          c.status === "active"
                            ? "text-[#10a37f]"
                            : "text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {c.status === "active" ? (
                          <CheckCircle2 className="size-3.5" />
                        ) : (
                          <AlertTriangle className="size-3.5" />
                        )}
                        {c.status === "active"
                          ? ar
                            ? "نشط"
                            : "Active"
                          : ar
                            ? "يحتاج إعادة ربط"
                            : "Needs re-auth"}
                      </span>
                      {c.last_error && (
                        <div className="mt-0.5 max-w-xs truncate text-[11px] text-destructive" dir="ltr">
                          {c.last_error}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-muted-foreground" dir="ltr">
                      {c.scopes.join(" ") || "—"}
                    </td>
                    <td className="px-5 py-3 text-xs">
                      {c.is_bound && c.bound_gateway_name ? (
                        <span>
                          {c.bound_gateway_name}
                          <span className="text-muted-foreground"> · </span>
                          <span className="font-mono text-muted-foreground" dir="ltr">
                            /{c.bound_gateway_slug}
                          </span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{ar ? "غير مربوط" : "Unbound"}</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-end">
                      <div className="inline-flex items-center gap-2">
                        {c.status !== "active" && (
                          <Link
                            href="/marketplace"
                            className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
                          >
                            {ar ? "إعادة الربط" : "Reconnect"}
                          </Link>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={disconnectingId === c.id}
                          onClick={() => void handleDisconnect(c)}
                          className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                          {ar ? "فصل" : "Disconnect"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Available Subscription Plans */}
      <div id="available-plans" className="space-y-4">
        <div className="flex items-center gap-2">
          <CreditCard className="size-4 text-muted-foreground" />
          <h3 className="text-base font-semibold">
            {ar ? "الباقات المتاحة والترقية" : "Available plans & upgrades"}
          </h3>
        </div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {plans.map((p) => {
            const isCurrent = activePlan?.plan_id === p.id;
            return (
              <div
                key={p.id}
                className={`flex flex-col justify-between rounded-2xl border bg-card p-5 ${
                  isCurrent ? "border-foreground" : "border-border"
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <h4 className="font-semibold">{p.name}</h4>
                    <span className="font-mono text-lg font-semibold tabular-nums" dir="ltr">
                      ${(p.monthly_price_cents / 100).toFixed(0)}/mo
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-muted-foreground" dir="auto">
                    {p.description}
                  </p>
                  <dl className="mt-4 space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">{ar ? "الأجهزة" : "Devices"}</dt>
                      <dd className="font-mono tabular-nums">{p.max_devices}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">{ar ? "بوابات MCP" : "MCP Gateways"}</dt>
                      <dd className="font-mono tabular-nums">{p.max_gateways}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">{ar ? "الخوادم الخارجية" : "Upstreams"}</dt>
                      <dd className="font-mono tabular-nums">{p.max_upstreams}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">{ar ? "الحد/دقيقة" : "Calls/min"}</dt>
                      <dd className="font-mono tabular-nums">{p.max_calls_per_min}</dd>
                    </div>
                  </dl>
                </div>
                <div className="mt-5 border-t border-border pt-3">
                  {isCurrent ? (
                    <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-foreground">
                      <span className="size-1.5 rounded-full bg-[#10a37f]" aria-hidden="true" />
                      {ar ? "باقتك الحالية" : "Current plan"}
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-10 w-full sm:min-h-8"
                      disabled={requestingPlanId === p.id}
                      onClick={() => void handleRequestUpgrade(p)}
                    >
                      {requestingPlanId === p.id
                        ? ar
                          ? "جارٍ الإرسال..."
                          : "Submitting..."
                        : ar
                          ? "طلب الترقية"
                          : "Request upgrade"}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
