"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { useAdmin } from "@/components/providers";
import { formatDateTime } from "@/lib/format";
import type { AdminHostRow, AdminOperationsOverview } from "@/lib/types";

type FleetTab = "hosts" | "alerts" | "jobs" | "approvals";

export function FleetView() {
  const { ar } = useAdmin();
  const [tab, setTab] = useState<FleetTab>("hosts");
  const [hosts, setHosts] = useState<AdminHostRow[]>([]);
  const [ops, setOps] = useState<AdminOperationsOverview>({ alerts: [], jobs: [], approvals: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [hRes, oRes] = await Promise.all([
        fetch("/api/v1/admin/hosts", { cache: "no-store" }),
        fetch("/api/v1/admin/operations", { cache: "no-store" }),
      ]);
      if (hRes.ok) setHosts(await hRes.json());
      if (oRes.ok) setOps(await oRes.json());
    } catch {
      toast.error(ar ? "تعذّر تحميل بيانات الأجهزة والعمليات" : "Failed to load fleet operations");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [hRes, oRes] = await Promise.all([
          fetch("/api/v1/admin/hosts", { cache: "no-store" }),
          fetch("/api/v1/admin/operations", { cache: "no-store" }),
        ]);
        if (!cancelled && hRes.ok) setHosts(await hRes.json());
        if (!cancelled && oRes.ok) setOps(await oRes.json());
      } catch {
        if (!cancelled) {
          toast.error(
            document.documentElement.lang === "ar"
              ? "تعذّر تحميل بيانات الأجهزة والعمليات"
              : "Failed to load fleet operations",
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

  const q = search.trim().toLowerCase();
  const filteredHosts = useMemo(
    () =>
      hosts.filter(
        (h) =>
          !q ||
          h.name.toLowerCase().includes(q) ||
          h.hostname.toLowerCase().includes(q) ||
          h.owner_email.toLowerCase().includes(q),
      ),
    [hosts, q],
  );
  const filteredAlerts = useMemo(
    () =>
      ops.alerts.filter(
        (a) =>
          !q ||
          a.host_name.toLowerCase().includes(q) ||
          a.message.toLowerCase().includes(q) ||
          a.owner_email.toLowerCase().includes(q),
      ),
    [ops.alerts, q],
  );
  const filteredJobs = useMemo(
    () =>
      ops.jobs.filter(
        (j) =>
          !q ||
          j.host_name.toLowerCase().includes(q) ||
          j.status.toLowerCase().includes(q) ||
          j.owner_email.toLowerCase().includes(q),
      ),
    [ops.jobs, q],
  );
  const filteredApprovals = useMemo(
    () =>
      ops.approvals.filter(
        (ap) =>
          !q ||
          ap.namespaced_tool.toLowerCase().includes(q) ||
          ap.owner_email.toLowerCase().includes(q),
      ),
    [ops.approvals, q],
  );

  const onlineCount = hosts.filter((h) => h.agent_online).length;
  const activeAlertsCount = ops.alerts.filter((a) => a.status === "active").length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1">
          {[
            { id: "hosts", label: ar ? `الأجهزة (${onlineCount}/${hosts.length})` : `Hosts (${onlineCount}/${hosts.length})` },
            { id: "alerts", label: ar ? `التنبيهات (${activeAlertsCount})` : `Alerts (${activeAlertsCount})` },
            { id: "jobs", label: ar ? `المهام (${ops.jobs.length})` : `Jobs (${ops.jobs.length})` },
            { id: "approvals", label: ar ? `الموافقات (${ops.approvals.length})` : `Approvals (${ops.approvals.length})` },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as FleetTab)}
              className={`min-h-[44px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[36px] ${
                tab === item.id
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60 sm:self-auto"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{ar ? "تحديث" : "Refresh"}</span>
        </button>
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={ar ? "بحث في المضيفين أو المالكين..." : "Search hosts or owners..."}
          className="min-h-[40px] w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm outline-none focus:border-foreground focus:ring-2 focus:ring-ring/30"
        />
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        {tab === "hosts" && (
          <>
            <div className="divide-y divide-border md:hidden">
              {filteredHosts.map((h) => (
                <div key={h.id} className="space-y-1.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{h.name}</p>
                      <p className="truncate text-start font-mono text-xs text-muted-foreground" dir="ltr">
                        {h.hostname}:{h.port}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-medium ${
                        h.agent_online ? "text-[#10a37f]" : "text-muted-foreground"
                      }`}
                    >
                      {h.agent_online ? (ar ? "متصل" : "Online") : ar ? "غير متصل" : "Offline"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {h.owner_email} · {h.connection_type} · {h.host_key_trusted ? (ar ? "مفتاح موثوق" : "Trusted key") : (ar ? "غير موثوق" : "No key")}
                  </p>
                </div>
              ))}
              {!loading && filteredHosts.length === 0 && (
                <p className="p-8 text-center text-xs text-muted-foreground">
                  {ar ? "لا توجد أجهزة مسجلة." : "No hosts registered."}
                </p>
              )}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-border text-xs font-medium text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 text-start">{ar ? "الجهاز" : "Host"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "النقل" : "Transport"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "ثقة المفتاح" : "Host key"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "الوكيل" : "Agent"}</th>
                    <th className="px-5 py-3 text-end">{ar ? "آخر ظهور" : "Last seen"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredHosts.map((h) => (
                    <tr key={h.id} className="hover:bg-muted/40">
                      <td className="px-5 py-3">
                        <div className="font-medium text-foreground">{h.name}</div>
                        <div className="font-mono text-xs text-muted-foreground" dir="ltr">
                          {h.hostname}:{h.port}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground" dir="ltr">
                        {h.owner_email}
                      </td>
                      <td className="px-4 py-3 text-xs text-foreground">{h.connection_type}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {h.host_key_trusted
                          ? ar
                            ? "موثوق"
                            : "Trusted"
                          : ar
                            ? "غير مضبوط"
                            : "Unset"}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span
                          className={`font-medium ${
                            h.agent_online ? "text-[#10a37f]" : "text-muted-foreground"
                          }`}
                        >
                          {h.agent_online ? (ar ? "متصل" : "Online") : ar ? "غير متصل" : "Offline"}
                        </span>
                        {h.agent_version && (
                          <span className="ms-1.5 font-mono text-[11px] text-muted-foreground" dir="ltr">
                            {h.agent_version}
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-end text-xs tabular-nums text-muted-foreground">
                        {formatDateTime(h.agent_last_seen_at, ar ? "ar" : "en")}
                      </td>
                    </tr>
                  ))}
                  {!loading && filteredHosts.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-5 py-10 text-center text-xs text-muted-foreground">
                        {ar ? "لا توجد أجهزة مسجلة." : "No hosts registered."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {tab === "alerts" && (
          <ul className="divide-y divide-border">
            {filteredAlerts.map((a) => (
              <li key={a.id} className="flex flex-col gap-1.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {a.host_name} · {a.metric}
                  </p>
                  <p className="text-xs text-muted-foreground">{a.message}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground" dir="ltr">
                    {a.owner_email} · {formatDateTime(a.last_seen_at, ar ? "ar" : "en")}
                  </p>
                </div>
                <div className="shrink-0 text-start sm:text-end">
                  <p
                    className={`text-xs font-medium ${
                      a.status === "resolved"
                        ? "text-muted-foreground"
                        : a.severity === "critical"
                          ? "text-destructive"
                          : "text-amber-600 dark:text-amber-400"
                    }`}
                  >
                    {a.status} · {a.severity}
                  </p>
                  <p className="font-mono text-xs tabular-nums text-muted-foreground" dir="ltr">
                    {a.value} / {a.threshold}
                  </p>
                </div>
              </li>
            ))}
            {!loading && filteredAlerts.length === 0 && (
              <li className="px-5 py-10 text-center text-xs text-muted-foreground">
                {ar ? "لا توجد تنبيهات." : "No alerts recorded."}
              </li>
            )}
          </ul>
        )}

        {tab === "jobs" && (
          <ul className="divide-y divide-border">
            {filteredJobs.map((j) => (
              <li key={j.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{j.host_name}</p>
                  <p className="text-xs text-muted-foreground" dir="ltr">
                    {j.owner_email} · {formatDateTime(j.started_at, ar ? "ar" : "en")}
                  </p>
                </div>
                <div className="shrink-0 text-start sm:text-end">
                  <p
                    className={`text-xs font-medium ${
                      j.status === "failed"
                        ? "text-destructive"
                        : j.status === "running"
                          ? "text-[#10a37f]"
                          : "text-muted-foreground"
                    }`}
                  >
                    {j.status}
                  </p>
                  <p className="font-mono text-xs tabular-nums text-muted-foreground" dir="ltr">
                    exit {j.exit_code}
                  </p>
                </div>
              </li>
            ))}
            {!loading && filteredJobs.length === 0 && (
              <li className="px-5 py-10 text-center text-xs text-muted-foreground">
                {ar ? "لا توجد مهام مسجلة." : "No jobs recorded."}
              </li>
            )}
          </ul>
        )}

        {tab === "approvals" && (
          <ul className="divide-y divide-border">
            {filteredApprovals.map((ap) => (
              <li key={ap.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm font-medium text-foreground" dir="ltr">
                    {ap.namespaced_tool}
                  </p>
                  <p className="text-xs text-muted-foreground" dir="ltr">
                    {ap.owner_email} · {formatDateTime(ap.requested_at, ar ? "ar" : "en")}
                  </p>
                </div>
                <span
                  className={`shrink-0 text-xs font-medium ${
                    ap.status === "pending"
                      ? "text-amber-600 dark:text-amber-400"
                      : ap.status === "approved"
                        ? "text-[#10a37f]"
                        : "text-muted-foreground"
                  }`}
                >
                  {ap.status}
                </span>
              </li>
            ))}
            {!loading && filteredApprovals.length === 0 && (
              <li className="px-5 py-10 text-center text-xs text-muted-foreground">
                {ar ? "لا توجد طلبات موافقة." : "No approval requests found."}
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
