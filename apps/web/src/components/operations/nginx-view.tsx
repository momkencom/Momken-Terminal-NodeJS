"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Folder, Globe, Play, RotateCw, ShieldCheck, Square, Terminal } from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import {
  OperationDeviceBar,
  OperationErrorState,
  OperationNoHostState,
} from "@/components/operations/operation-device-bar";
import { ProxyHubPanel } from "@/components/operations/proxy-hub-panel";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useWorkspace } from "@/components/workspace-context";
import { resolveOperationHostID } from "@/lib/operation-host";
import { useLocale } from "@/lib/preferences";

type NginxSite = {
  name: string;
  path: string;
  enabled: boolean;
  server_names: string[];
  listens: string[];
  upstreams: string[];
};

type NginxInspectionResponse = {
  collected_at: string;
  installed: boolean;
  version: string;
  service_status: string;
  config_valid: boolean;
  config_test_output: string;
  sites: NginxSite[];
  error_logs: string[];
};

export function NginxView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hosts, preferredDeviceHost } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);

  const [data, setData] = useState<NginxInspectionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<"reload" | "restart" | "start" | "stop" | null>(null);

  const refresh = useCallback(async () => {
    if (!hostID) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/nginx`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as NginxInspectionResponse & {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setData(body);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not inspect Nginx");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  async function runTestConfig() {
    if (!hostID || actionBusy) return;
    setActionBusy(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/nginx/action`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "test" }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        output?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "nginx -t failed");
      if (body.ok) {
        toast.success(ar ? "بنية إعدادات Nginx سليمة" : "Nginx configuration syntax is valid");
      } else {
        toast.error(ar ? "فحص الإعدادات أرجع أخطاء" : "Nginx syntax test reported errors");
      }
      setData((current) =>
        current
          ? {
              ...current,
              config_valid: Boolean(body.ok),
              config_test_output: body.output ?? current.config_test_output,
            }
          : current,
      );
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Nginx test failed");
    } finally {
      setActionBusy(false);
    }
  }

  async function confirmServiceAction() {
    if (!pendingAction || !hostID) return;
    setActionBusy(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/nginx/action`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: pendingAction }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Nginx action failed");
      toast.success(
        ar
          ? `تم تنفيذ (${pendingAction}) على Nginx`
          : `Nginx ${pendingAction} completed`,
      );
      setPendingAction(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Nginx action failed");
    } finally {
      setActionBusy(false);
    }
  }

  const isAgentOffline =
    selectedHost?.connection_type === "agent" && !selectedHost.agent_online;
  const serviceActive = data?.service_status === "active";

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="nginx"
        title={ar ? "إدارة Nginx والمواقع" : "Nginx & virtual hosts"}
        description={
          ar
            ? "فحص صلاحية الإعدادات (nginx -t)، المضيفات الافتراضية، المنافذ وسجلات الأخطاء"
            : "Syntax validation (nginx -t), virtual host blocks, proxy upstreams and error logs"
        }
        hosts={hosts}
        hostID={hostID}
        selectedHost={selectedHost}
        locale={locale}
        loading={loading}
        onSelectHost={(next) => {
          setData(null);
          setError("");
          setSelectedHostID(next);
        }}
        onRefresh={() => void refresh()}
      />

      {!hostID ? (
        <OperationNoHostState locale={locale} />
      ) : isAgentOffline ? (
        <OperationErrorState locale={locale} offlineAgent onRetry={() => void refresh()} />
      ) : error ? (
        <OperationErrorState locale={locale} error={error} onRetry={() => void refresh()} />
      ) : loading && !data ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[1, 2, 3, 4].map((item) => (
              <Skeleton key={item} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : data && !data.installed ? (
        <Card className="shadow-none">
          <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
            <Globe className="size-8 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {ar ? "خادم Nginx غير مثبت على هذا الجهاز" : "Nginx is not installed on this device"}
              </p>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "لم يتم العثور على الأمر nginx ضمن المسار القياسي للنظام."
                  : "The nginx binary was not detected in the host PATH."}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : data ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 pb-1">
                <CardDescription>{ar ? "حالة الخدمة" : "Service state"}</CardDescription>
              </CardHeader>
              <CardContent className="px-4">
                <p
                  className={`text-xl font-semibold ${
                    serviceActive
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-destructive"
                  }`}
                >
                  {data.service_status || "unknown"}
                </p>
                <p className="mt-1 truncate font-mono text-xs text-muted-foreground" dir="ltr">
                  {data.version || "nginx"}
                </p>
              </CardContent>
            </Card>

            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 pb-1">
                <CardDescription>{ar ? "فحص الإعدادات" : "Config syntax"}</CardDescription>
              </CardHeader>
              <CardContent className="px-4">
                <p
                  className={`flex items-center gap-1.5 text-xl font-semibold ${
                    data.config_valid
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-destructive"
                  }`}
                >
                  {data.config_valid ? (
                    <CheckCircle2 className="size-4" />
                  ) : (
                    <AlertTriangle className="size-4" />
                  )}
                  {data.config_valid
                    ? ar
                      ? "سليم"
                      : "Valid"
                    : ar
                      ? "يوجد خطأ"
                      : "Invalid"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">nginx -t</p>
              </CardContent>
            </Card>

            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 pb-1">
                <CardDescription>{ar ? "المواقع المفعلة" : "Enabled sites"}</CardDescription>
              </CardHeader>
              <CardContent className="px-4">
                <p className="text-2xl font-semibold tabular-nums">
                  {data.sites.filter((s) => s.enabled).length} / {data.sites.length}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  sites-available & conf.d
                </p>
              </CardContent>
            </Card>

            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 pb-1">
                <CardDescription>{ar ? "سجل الأخطاء" : "Error log lines"}</CardDescription>
              </CardHeader>
              <CardContent className="px-4">
                <p className="text-2xl font-semibold tabular-nums">
                  {data.error_logs.length}
                </p>
                <p className="mt-1 truncate font-mono text-xs text-muted-foreground" dir="ltr">
                  /var/log/nginx/error.log
                </p>
              </CardContent>
            </Card>
          </div>

          <Card className="shadow-none">
            <CardHeader className="gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Globe className="size-4 text-muted-foreground" />
                  {ar ? "المضيفات الافتراضية (Virtual Hosts)" : "Virtual host configurations"}
                </CardTitle>
                <CardDescription>
                  {ar
                    ? "يتم التحقق من سلامة الصياغة قبل تنفيذ reload"
                    : "Reload verifies syntax with nginx -t before applying changes"}
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={actionBusy}
                  onClick={() => void runTestConfig()}
                >
                  <ShieldCheck className="size-3.5" />
                  {ar ? "فحص nginx -t" : "Test config"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={actionBusy}
                  onClick={() => setPendingAction("reload")}
                >
                  <RotateCw className="size-3.5" />
                  {ar ? "إعادة تحميل" : "Reload"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={actionBusy}
                  onClick={() => setPendingAction(serviceActive ? "restart" : "start")}
                >
                  {serviceActive ? (
                    <RotateCw className="size-3.5" />
                  ) : (
                    <Play className="size-3.5" />
                  )}
                  {serviceActive
                    ? ar
                      ? "إعادة تشغيل"
                      : "Restart"
                    : ar
                      ? "تشغيل"
                      : "Start"}
                </Button>
                {serviceActive && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    disabled={actionBusy}
                    onClick={() => setPendingAction("stop")}
                  >
                    <Square className="size-3.5" />
                    {ar ? "إيقاف" : "Stop"}
                  </Button>
                )}
                <Link
                  href={`/terminal?host=${encodeURIComponent(hostID)}`}
                  className={buttonVariants({ variant: "outline", size: "sm", className: "gap-1.5" })}
                >
                  <Terminal className="size-3.5" />
                  {ar ? "الطرفية" : "Terminal"}
                </Link>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {data.sites.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  {ar
                    ? "لم يتم العثور على ملفات مواقع في sites-available أو conf.d."
                    : "No site configuration files discovered under sites-available or conf.d."}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableHead className="ps-4">{ar ? "الملف" : "Site config"}</TableHead>
                        <TableHead>{ar ? "الحالة" : "Enabled"}</TableHead>
                        <TableHead>{ar ? "النطاقات" : "Server names"}</TableHead>
                        <TableHead>{ar ? "المنافذ" : "Listen"}</TableHead>
                        <TableHead className="pe-4">{ar ? "الوجهات (proxy_pass)" : "Upstreams"}</TableHead>
                        <TableHead className="pe-4 text-end">{ar ? "الملفات" : "Files"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.sites.map((site) => {
                        const parentDir = site.path.includes("/")
                          ? site.path.slice(0, site.path.lastIndexOf("/")) || "/"
                          : "/etc/nginx/sites-available";
                        return (
                        <TableRow key={site.path}>
                          <TableCell className="ps-4" dir="ltr">
                            <p className="font-mono text-xs font-medium">{site.name}</p>
                            <p className="font-mono text-[11px] text-muted-foreground">{site.path}</p>
                          </TableCell>
                          <TableCell className="text-xs">
                            <span
                              className={
                                site.enabled
                                  ? "font-medium text-emerald-700 dark:text-emerald-400"
                                  : "text-muted-foreground"
                              }
                            >
                              {site.enabled
                                ? ar
                                  ? "مفعل"
                                  : "Enabled"
                                : ar
                                  ? "معطل"
                                  : "Disabled"}
                            </span>
                          </TableCell>
                          <TableCell className="max-w-56 truncate font-mono text-xs" dir="ltr">
                            {site.server_names.length ? site.server_names.join(", ") : "—"}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground tabular-nums" dir="ltr">
                            {site.listens.length ? site.listens.join(", ") : "—"}
                          </TableCell>
                          <TableCell className="max-w-56 truncate pe-4 font-mono text-xs text-muted-foreground" dir="ltr">
                            {site.upstreams.length ? site.upstreams.join(", ") : "—"}
                          </TableCell>
                          <TableCell className="pe-4 text-end">
                            <Link
                              href={`/files?host=${encodeURIComponent(hostID)}&path=${encodeURIComponent(parentDir)}`}
                              className={buttonVariants({ variant: "ghost", size: "sm", className: "h-7 gap-1.5 text-xs" })}
                            >
                              <Folder className="size-3.5" />
                              {ar ? "فتح المجلد" : "Open folder"}
                            </Link>
                          </TableCell>
                        </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="text-sm font-medium">
                  {ar ? "مخرجات nginx -t" : "Configuration test output (nginx -t)"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <pre
                  className="max-h-56 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-5"
                  dir="ltr"
                >
                  {data.config_test_output || "—"}
                </pre>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="text-sm font-medium">
                  {ar ? "آخر أسطر سجل الأخطاء" : "Recent error.log lines"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <pre
                  className="max-h-56 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-5"
                  dir="ltr"
                >
                  {data.error_logs.length ? data.error_logs.join("\n") : (ar ? "لا توجد أسطر أخطاء حديثة." : "No recent error log lines.")}
                </pre>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {hostID ? <ProxyHubPanel key={hostID} hostID={hostID} locale={locale} /> : null}

      <ConfirmActionDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open && !actionBusy) setPendingAction(null);
        }}
        title={ar ? "تأكيد إجراء Nginx" : "Confirm Nginx service action"}
        description={
          pendingAction
            ? ar
              ? `هل تريد تنفيذ (${pendingAction}) على خدمة Nginx؟ قد تنقطع الطلبات النشطة مؤقتاً أثناء الإيقاف أو إعادة التشغيل.`
              : `Run ${pendingAction} on Nginx? Active HTTP traffic may be briefly interrupted on stop or restart.`
            : ""
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "تنفيذ" : "Confirm"}
        busy={actionBusy}
        onConfirm={() => void confirmServiceAction()}
      />
    </div>
  );
}
