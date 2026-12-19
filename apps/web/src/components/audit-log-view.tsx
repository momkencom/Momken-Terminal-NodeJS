"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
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

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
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
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : ar
            ? "تعذر تحميل سجل التدقيق"
            : "Could not load audit log",
      );
    } finally {
      setLoading(false);
    }
  }, [query, category, hostFilter, statusFilter, ar]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [load]);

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

  function statusVariant(status: AuditItem["status"]) {
    if (status === "error" || status === "active") return "destructive" as const;
    if (status === "warning") return "secondary" as const;
    return "outline" as const;
  }

  return (
    <div className="space-y-4" dir={ar ? "rtl" : "ltr"}>
      <Card className="shadow-none">
        <CardHeader className="gap-4 border-b border-border pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldAlert className="size-4 text-primary" />
                {ar ? "سجل التدقيق والنشاط الموحّد" : "Unified audit & activity log"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "يجمع العمليات الإدارية وتنبيهات الموارد وتسليمات Webhook ونشر Proxy Hub بدون عرض أي أسرار."
                  : "Aggregates host operations, resource alerts, webhook deliveries, and Proxy Hub deploys with secrets redacted."}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void load()} className="gap-1.5">
                <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
                {ar ? "تحديث" : "Refresh"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={data.items.length === 0}
                onClick={exportCsv}
                className="gap-1.5"
              >
                <Download className="size-3.5" />
                {ar ? "تصدير CSV" : "Export CSV"}
              </Button>
            </div>
          </div>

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
                    : category === "operations"
                      ? ar
                        ? "العمليات"
                        : "Operations"
                      : category === "proxy_hub"
                        ? "Proxy Hub"
                        : category === "alerts"
                          ? ar
                            ? "التنبيهات"
                            : "Alerts"
                          : category === "webhooks"
                            ? "Webhooks"
                            : category === "security"
                              ? ar
                                ? "الأمان"
                                : "Security"
                              : category === "mcp"
                                ? "MCP / AI"
                                : ar
                                  ? "الإعدادات"
                                  : "Settings"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{ar ? "كل الفئات" : "All categories"}</SelectItem>
                <SelectItem value="operations">{ar ? "العمليات" : "Operations"}</SelectItem>
                <SelectItem value="proxy_hub">Proxy Hub</SelectItem>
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
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge variant="outline" className="text-[11px] font-normal">
                          {item.category}
                        </Badge>
                        <Badge variant={statusVariant(item.status)} className="text-[11px]">
                          {item.status}
                        </Badge>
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
                        <TableCell>
                          <Badge variant="outline" className="text-[11px] font-normal">
                            {item.category}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusVariant(item.status)} className="text-[11px]">
                            {item.status}
                          </Badge>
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
