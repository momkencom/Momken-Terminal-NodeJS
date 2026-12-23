"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { useAdmin } from "@/components/providers";
import { csvCell, formatDateTime } from "@/lib/format";
import type { AdminAuditRow } from "@/lib/types";

export function AuditView() {
  const { ar, liveAuditEvents, streamState, clearLiveAuditEvents } = useAdmin();
  const [rows, setRows] = useState<AdminAuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [actorFilter, setActorFilter] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/admin/audit", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as AdminAuditRow[];
        setRows(data);
        clearLiveAuditEvents();
      }
    } catch {
      toast.error(ar ? "تعذّر تحميل سجل التدقيق" : "Failed to load audit log");
    } finally {
      setLoading(false);
    }
  }, [ar, clearLiveAuditEvents]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/v1/admin/audit", { cache: "no-store" });
        if (!cancelled && res.ok) {
          const data = (await res.json()) as AdminAuditRow[];
          if (!cancelled) {
            setRows(data);
            clearLiveAuditEvents();
          }
        }
      } catch {
        if (!cancelled) {
          toast.error(
            document.documentElement.lang === "ar"
              ? "تعذّر تحميل سجل التدقيق"
              : "Failed to load audit log",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clearLiveAuditEvents]);

  const mergedRows = useMemo(() => {
    const map = new Map<number, AdminAuditRow>();
    for (const r of liveAuditEvents) map.set(r.id, r);
    for (const r of rows) if (!map.has(r.id)) map.set(r.id, r);
    return Array.from(map.values()).sort((a, b) => b.id - a.id);
  }, [rows, liveAuditEvents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedRows.filter((ev) => {
      if (actorFilter !== "all" && ev.actor_type !== actorFilter) return false;
      if (!q) return true;
      return (
        ev.action.toLowerCase().includes(q) ||
        ev.user_email.toLowerCase().includes(q) ||
        ev.resource_type.toLowerCase().includes(q) ||
        (ev.resource_id ?? "").toLowerCase().includes(q)
      );
    });
  }, [mergedRows, search, actorFilter]);

  function exportCsv() {
    const header = ["id", "created_at", "user_email", "actor_type", "action", "resource_type", "resource_id"];
    const lines = [
      header.join(","),
      ...filtered.map((ev) =>
        [
          csvCell(ev.id),
          csvCell(ev.created_at),
          csvCell(ev.user_email),
          csvCell(ev.actor_type),
          csvCell(ev.action),
          csvCell(ev.resource_type),
          csvCell(ev.resource_id ?? ""),
        ].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `momken-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <span
            className={`size-1.5 rounded-full ${
              streamState.status === "connected" ? "bg-[#10a37f]" : "bg-amber-500"
            }`}
            aria-hidden="true"
          />
          <span>
            {streamState.status === "connected"
              ? ar
                ? "بث أحداث التدقيق المباشر متصل"
                : "Live audit stream connected"
              : ar
                ? "جارٍ إعادة الاتصال ببث التدقيق..."
                : "Reconnecting to audit stream..."}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {filtered.length} {ar ? "حدث" : "events"}
          </span>
        </p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-muted"
          >
            <Download className="size-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-muted disabled:opacity-60"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{ar ? "تحديث" : "Refresh"}</span>
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "بحث بالإجراء أو المستخدم أو المورد..." : "Search action, actor, or resource..."}
            className="min-h-[40px] w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm"
          />
        </div>
        <select
          aria-label={ar ? "تصفية حسب الفاعل" : "Filter by actor type"}
          value={actorFilter}
          onChange={(e) => setActorFilter(e.target.value)}
          className="min-h-[40px] rounded-lg border border-input bg-background px-3 text-xs"
        >
          <option value="all">{ar ? "كل المصادر" : "All actors"}</option>
          <option value="user">user</option>
          <option value="agent">agent</option>
          <option value="mcp">mcp</option>
          <option value="system">system</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="divide-y divide-border md:hidden">
          {filtered.map((ev) => (
            <div key={ev.id} className="space-y-1 p-4">
              <p className="text-start font-mono text-xs font-medium text-foreground" dir="ltr">
                {ev.action}
              </p>
              <p className="text-start text-xs text-muted-foreground" dir="ltr">
                {ev.user_email} · {ev.actor_type} · {ev.resource_type}
              </p>
              <p className="text-[11px] tabular-nums text-muted-foreground">
                {formatDateTime(ev.created_at, ar ? "ar" : "en")}
              </p>
            </div>
          ))}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border text-xs font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3 text-start">{ar ? "الإجراء" : "Action"}</th>
                <th className="px-4 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                <th className="px-4 py-3 text-start">{ar ? "المصدر" : "Actor"}</th>
                <th className="px-4 py-3 text-start">{ar ? "المورد" : "Resource"}</th>
                <th className="px-5 py-3 text-end">{ar ? "الوقت" : "Time"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((ev) => (
                <tr key={ev.id} className="hover:bg-muted/40">
                  <td className="px-5 py-3 text-start font-mono text-xs text-foreground" dir="ltr">
                    {ev.action}
                  </td>
                  <td className="px-4 py-3 text-start text-xs text-muted-foreground" dir="ltr">
                    {ev.user_email}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{ev.actor_type}</td>
                  <td className="px-4 py-3 text-start font-mono text-xs text-muted-foreground" dir="ltr">
                    {ev.resource_type}
                    {ev.resource_id ? `:${ev.resource_id.slice(0, 12)}` : ""}
                  </td>
                  <td className="px-5 py-3 text-end text-xs tabular-nums text-muted-foreground">
                    {formatDateTime(ev.created_at, ar ? "ar" : "en")}
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-xs text-muted-foreground">
                    {ar ? "لا توجد أحداث تدقيق مطابقة." : "No matching audit events."}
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
