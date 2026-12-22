"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Download, RefreshCw, Search, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import {
  createReconnectingSseClient,
  type ReconnectingSseClient,
  type SseConnectionState,
} from "@/lib/sse-reconnect";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocale } from "@/lib/preferences";

type AuditItem = {
  id: string;
  source: "audit" | "alert" | "webhook";
  category: string;
  action: string;
  summary: string;
  status: "ok" | "warning" | "error" | "active" | "resolved";
  actor: string;
  host_id: string | null;
  host_name: string | null;
  resource_type: string;
  resource_id: string | null;
  created_at: string;
  details: Record<string, unknown>;
};

type AuditResponse = {
  items: AuditItem[];
  total: number;
  hosts: Array<{ id: string; name: string }>;
  categories: string[];
};

type AuditLiveEventNotification = {
  source: "audit" | "webhook";
  category: string;
  action: string;
  status: "ok" | "warning" | "error";
  actor: string;
  resourceType: string;
  resourceId?: string | null;
  createdAt: string;
};

const INITIAL_SSE_STATE: SseConnectionState = {
  status: "connecting",
  attempt: 0,
  backoffMs: null,
  nextRetryAt: null,
  lastErrorAt: null,
};

function escapeCsvCell(raw: string): string {
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function AuditLogView() {
  const { locale } = useLocale();
  const ar = locale === "ar";

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [hostFilter, setHostFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  const [data, setData] = useState<AuditResponse>({
    items: [],
    total: 0,
    hosts: [],
    categories: ["operations", "proxy_hub", "alerts", "webhooks", "security", "mcp", "settings"],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sseState, setSseState] = useState<SseConnectionState>(INITIAL_SSE_STATE);
  const [latestLiveEvent, setLatestLiveEvent] = useState<AuditLiveEventNotification | null>(null);
  const [liveEventCount, setLiveEventCount] = useState(0);

  const loadRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  const sseClientRef = useRef<ReconnectingSseClient | null>(null);
  const sseRefreshTimerRef = useRef<number | null>(null);
  const lastToastAtRef = useRef(0);
  const arRef = useRef(ar);
  useEffect(() => {
    arRef.current = ar;
  }, [ar]);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError("");
      }
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set("q", query.trim());
        if (category !== "all") params.set("category", category);
        if (hostFilter !== "all") params.set("host_id", hostFilter);
        if (statusFilter !== "all") params.set("status", statusFilter);
        params.set("limit", "250");

        const response = await fetch(`/api/v1/audit?${params.toString()}`, {
          cache: "no-store",
        });
        const body = (await response.json().catch(() => ({}))) as AuditResponse & {
          error?: string;
          message?: string;
        };
        if (!response.ok) {
          throw new Error(body.error || body.message || `HTTP ${response.status}`);
        }
        setData(body);
        if (silent) setError("");
      } catch (reason) {
        if (!silent) {
          setError(
            reason instanceof Error
              ? reason.message
              : ar
                ? "تعذر تحميل سجل التدقيق"
                : "Could not load audit log",
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [query, category, hostFilter, statusFilter, ar],
  );

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(false);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (typeof EventSource === "undefined") {
      return;
    }

    const scheduleSilentRefresh = () => {
      if (sseRefreshTimerRef.current !== null) return;
      sseRefreshTimerRef.current = window.setTimeout(() => {
        sseRefreshTimerRef.current = null;
        void loadRef.current(true);
      }, 250);
    };

    const client = createReconnectingSseClient({
      url: "/api/v1/events/stream",
      withCredentials: true,
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      jitterRatio: 0.25,
      onStateChange: (next) => {
        setSseState(next);
      },
      events: {
        connected: () => {
          // Connection verified
        },
        "audit.logged": (event) => {
          try {
            const payload = JSON.parse(event.data) as AuditLiveEventNotification;
            if (!payload || typeof payload.action !== "string") return;
            setLatestLiveEvent(payload);
            setLiveEventCount((c) => c + 1);
            scheduleSilentRefresh();

            const now = Date.now();
            if (now - lastToastAtRef.current >= 4_000) {
              lastToastAtRef.current = now;
              const label = arRef.current
                ? `حدث تدقيق مباشر: ${payload.action}`
                : `Live audit event: ${payload.action}`;
              if (payload.status === "error") {
                toast.error(label);
              } else if (payload.status === "warning") {
                toast.warning(label);
              } else if (payload.category === "security") {
                toast.info(label);
              }
            }
          } catch {
            // ignore malformed frame
          }
        },
        "alert.updated": () => {
          scheduleSilentRefresh();
        },
      },
    });

    sseClientRef.current = client;

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      client.pause();
    } else {
      client.connect();
    }

    const handleOnline = () => {
      client.reconnectNow();
      void loadRef.current(true);
    };
    const handleOffline = () => {
      client.pause();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        if (
          client.getState().status === "reconnecting" &&
          (typeof navigator === "undefined" || navigator.onLine !== false)
        ) {
          client.reconnectNow();
        }
        void loadRef.current(true);
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (sseRefreshTimerRef.current !== null) {
        window.clearTimeout(sseRefreshTimerRef.current);
        sseRefreshTimerRef.current = null;
      }
      client.close();
      sseClientRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (sseState.status === "connected") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadRef.current(true);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [sseState.status]);

  function exportCsv() {
    if (data.items.length === 0) {
      toast.info(ar ? "لا توجد أحداث للتصدير" : "No events to export");
      return;
    }
    const headers = [
      "timestamp",
      "category",
      "source",
      "status",
      "actor",
      "host",
      "action",
      "summary",
    ];
    const lines = [
      headers.join(","),
      ...data.items.map((item) =>
        [
          item.created_at,
          item.category,
          item.source,
          item.status,
          item.actor,
          item.host_name ?? item.host_id ?? "",
          item.action,
          item.summary,
        ]
          .map((cell) => escapeCsvCell(String(cell)))
          .join(","),
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join("\n")}`], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `momken-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(ar ? "تم تصدير ملف CSV" : "Exported CSV");
  }

  function statusDotClass(status: AuditItem["status"]) {
    if (status === "error" || status === "active") return "bg-destructive";
    if (status === "warning") return "bg-amber-500";
    return "bg-[#10a37f]";
  }

  function categoryLabel(cat: string) {
    if (cat === "operations") return ar ? "العمليات" : "Operations";
    if (cat === "proxy_hub") return ar ? "البوابة" : "Gateway";
    if (cat === "alerts") return ar ? "التنبيهات" : "Alerts";
    if (cat === "webhooks") return "Webhooks";
    if (cat === "security") return ar ? "الأمان" : "Security";
    if (cat === "mcp") return "MCP / AI";
    return ar ? "الإعدادات" : "Settings";
  }

  return (
    <div className="space-y-4" dir={ar ? "rtl" : "ltr"}>
      <Card className="rounded-2xl border-border bg-card shadow-none">
        <CardHeader className="gap-4 border-b border-border pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldAlert className="size-4 text-muted-foreground" />
                {ar ? "سجل التدقيق والنشاط الموحّد" : "Unified audit & activity log"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "يجمع العمليات الإدارية وتنبيهات الموارد وتسليمات Webhook وأحداث بوابة MCP بدون عرض أي أسرار."
                  : "Aggregates host operations, resource alerts, webhook deliveries, and MCP Gateway events with secrets redacted."}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 text-xs font-medium text-foreground"
                role="status"
                aria-live="polite"
              >
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    sseState.status === "connected"
                      ? "bg-[#10a37f] animate-pulse"
                      : sseState.status === "reconnecting"
                        ? "bg-amber-500"
                        : "bg-muted-foreground/45"
                  }`}
                  aria-hidden="true"
                />
                <span className="tabular-nums">
                  {sseState.status === "connected"
                    ? ar
                      ? "بث مباشر"
                      : "Live"
                    : sseState.status === "reconnecting"
                      ? ar
                        ? `إعادة #${sseState.attempt}`
                        : `Retry #${sseState.attempt}`
                      : sseState.status === "paused"
                        ? ar
                          ? "غير متصل"
                          : "Offline"
                        : ar
                          ? "اتصال…"
                          : "Connecting…"}
                </span>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (sseClientRef.current && sseClientRef.current.getState().status !== "connected") {
                    sseClientRef.current.reconnectNow();
                  }
                  void load(false);
                }}
                className="min-h-9 gap-1.5"
              >
                <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
                {ar ? "تحديث" : "Refresh"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={data.items.length === 0}
                onClick={exportCsv}
                className="min-h-9 gap-1.5"
              >
                <Download className="size-3.5" />
                {ar ? "تصدير CSV" : "Export CSV"}
              </Button>
            </div>
          </div>

          {latestLiveEvent && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/35 px-3 py-2 text-xs"
              role="status"
              aria-live="polite"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <BellRing className="size-3.5 shrink-0 text-[#10a37f]" aria-hidden="true" />
                <span className="font-medium text-foreground">
                  {ar ? "أحدث إشعار مباشر:" : "Latest live event:"}
                </span>
                <span className="truncate font-mono text-foreground" dir="ltr">
                  {latestLiveEvent.action}
                </span>
                <span className="text-muted-foreground">
                  ({categoryLabel(latestLiveEvent.category)} · {latestLiveEvent.status})
                </span>
                {liveEventCount > 1 && (
                  <span className="rounded-md bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                    +{liveEventCount}
                  </span>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setLatestLiveEvent(null);
                  setLiveEventCount(0);
                }}
                aria-label={ar ? "إخفاء الإشعار" : "Dismiss live notification"}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_160px_180px_150px]">
            <div className="relative">
              <Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  ar
                    ? "ابحث بالإجراء أو الجهاز أو الملخص…"
                    : "Search action, device, or summary…"
                }
                className="h-9 ps-8 text-xs"
              />
            </div>

            <Select value={category} onValueChange={(v) => setCategory(v ?? "all")}>
              <SelectTrigger className="h-9 w-full text-xs">
                <SelectValue placeholder={ar ? "الفئة" : "Category"}>
                  {category === "all"
                    ? ar
                      ? "كل الفئات"
                      : "All categories"
                    : categoryLabel(category)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{ar ? "كل الفئات" : "All categories"}</SelectItem>
                <SelectItem value="operations">{ar ? "العمليات" : "Operations"}</SelectItem>
                <SelectItem value="proxy_hub">{ar ? "البوابة" : "Gateway"}</SelectItem>
                <SelectItem value="alerts">{ar ? "التنبيهات" : "Alerts"}</SelectItem>
                <SelectItem value="webhooks">Webhooks</SelectItem>
                <SelectItem value="security">{ar ? "الأمان" : "Security"}</SelectItem>
                <SelectItem value="mcp">MCP / AI</SelectItem>
                <SelectItem value="settings">{ar ? "الإعدادات" : "Settings"}</SelectItem>
              </SelectContent>
            </Select>

            <Select value={hostFilter} onValueChange={(v) => setHostFilter(v ?? "all")}>
              <SelectTrigger className="h-9 w-full text-xs">
                <SelectValue placeholder={ar ? "الجهاز" : "Device"}>
                  {hostFilter === "all"
                    ? ar
                      ? "كل الأجهزة"
                      : "All devices"
                    : data.hosts.find((h) => h.id === hostFilter)?.name ?? hostFilter}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{ar ? "كل الأجهزة" : "All devices"}</SelectItem>
                {data.hosts.map((h) => (
                  <SelectItem key={h.id} value={h.id}>
                    {h.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? "all")}>
              <SelectTrigger className="h-9 w-full text-xs">
                <SelectValue placeholder={ar ? "الحالة" : "Status"}>
                  {statusFilter === "all"
                    ? ar
                      ? "كل الحالات"
                      : "All statuses"
                    : statusFilter === "ok"
                      ? "OK"
                      : statusFilter === "warning"
                        ? ar
                          ? "تحذير"
                          : "Warning"
                        : statusFilter === "error"
                          ? ar
                            ? "خطأ"
                            : "Error"
                          : statusFilter === "active"
                            ? ar
                              ? "نشط"
                              : "Active"
                            : ar
                              ? "تم الحل"
                              : "Resolved"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{ar ? "كل الحالات" : "All statuses"}</SelectItem>
                <SelectItem value="ok">OK</SelectItem>
                <SelectItem value="warning">{ar ? "تحذير" : "Warning"}</SelectItem>
                <SelectItem value="error">{ar ? "خطأ" : "Error"}</SelectItem>
                <SelectItem value="active">{ar ? "نشط" : "Active"}</SelectItem>
                <SelectItem value="resolved">{ar ? "تم الحل" : "Resolved"}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {error ? (
            <div className="p-6 text-sm text-destructive">{error}</div>
          ) : loading && data.items.length === 0 ? (
            <div className="space-y-2 p-4">
              {[1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : data.items.length === 0 ? (
            <p className="py-14 text-center text-sm text-muted-foreground">
              {ar ? "لا توجد أحداث مطابقة لمرشحات البحث." : "No audit events match the active filters."}
            </p>
          ) : (
            <>
              <div className="divide-y divide-border md:hidden">
                {data.items.map((item) => (
                  <div key={item.id} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-medium text-foreground" dir="ltr">
                          {item.action}
                        </p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {new Date(item.created_at).toLocaleString(ar ? "ar-EG" : "en-US")}
                          {item.host_name ? ` · ${item.host_name}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                        <span>{categoryLabel(item.category)}</span>
                        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                          <span className={`size-1.5 rounded-full ${statusDotClass(item.status)}`} />
                          {item.status}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs leading-5 text-muted-foreground">{item.summary}</p>
                  </div>
                ))}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30 hover:bg-muted/30">
                      <TableHead className="ps-4">{ar ? "الوقت" : "Time"}</TableHead>
                      <TableHead>{ar ? "الفئة" : "Category"}</TableHead>
                      <TableHead>{ar ? "الحالة" : "Status"}</TableHead>
                      <TableHead>{ar ? "الجهاز" : "Device"}</TableHead>
                      <TableHead>{ar ? "الإجراء" : "Action"}</TableHead>
                      <TableHead className="pe-4">{ar ? "التفاصيل" : "Summary"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="whitespace-nowrap ps-4 text-xs text-muted-foreground tabular-nums">
                          {new Date(item.created_at).toLocaleString(ar ? "ar-EG" : "en-US")}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {categoryLabel(item.category)}
                        </TableCell>
                        <TableCell>
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                            <span className={`size-1.5 rounded-full ${statusDotClass(item.status)}`} />
                            {item.status}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-40 truncate text-xs">
                          {item.host_name ?? item.host_id ?? "—"}
                        </TableCell>
                        <TableCell className="font-mono text-xs" dir="ltr">
                          {item.action}
                        </TableCell>
                        <TableCell className="max-w-md pe-4 text-xs text-muted-foreground">
                          <span className="line-clamp-2">{item.summary}</span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        {ar
          ? `عرض ${data.items.length} من أصل ${data.total} حدث.`
          : `Showing ${data.items.length} of ${data.total} matching event(s).`}
      </p>
    </div>
  );
}
