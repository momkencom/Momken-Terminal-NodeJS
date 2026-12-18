"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Boxes, Eye, FileText, Play, Rocket, RotateCcw, Square } from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import {
  OperationDeviceBar,
  OperationErrorState,
  OperationNoHostState,
} from "@/components/operations/operation-device-bar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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

type CoolifyContainer = {
  id: string;
  image: string;
  name: string;
  status: string;
  ports: string;
  role: "core" | "managed";
  managed: boolean;
  application_id?: string;
  service_type?: string;
};

type CoolifyInspectionResponse = {
  collected_at: string;
  installed: boolean;
  data_dir_present: boolean;
  proxy_running: boolean;
  core_containers: CoolifyContainer[];
  managed_containers: CoolifyContainer[];
  warnings: string[];
};

type PendingAction = {
  container: CoolifyContainer;
  action: "start" | "stop" | "restart";
} | null;

export function CoolifyView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hosts, preferredDeviceHost } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);

  const [data, setData] = useState<CoolifyInspectionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalLoading, setModalLoading] = useState(false);
  const [inspectDialog, setInspectDialog] = useState<{ name: string; content: string } | null>(null);
  const [logsDialog, setLogsDialog] = useState<{ name: string; content: string } | null>(null);

  const refresh = useCallback(async () => {
    if (!hostID) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/coolify`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as CoolifyInspectionResponse & {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setData(body);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not inspect Coolify");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  async function openInspect(container: CoolifyContainer) {
    if (!hostID) return;
    setModalLoading(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/docker/${encodeURIComponent(container.id)}/inspect`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as { inspect?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "Inspect failed");
      setInspectDialog({ name: container.name, content: body.inspect ?? "" });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Inspect failed");
    } finally {
      setModalLoading(false);
    }
  }

  async function openLogs(container: CoolifyContainer) {
    if (!hostID) return;
    setModalLoading(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/docker/${encodeURIComponent(container.id)}/logs?tail=120`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as { logs?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load logs");
      setLogsDialog({ name: container.name, content: body.logs ?? "" });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not load logs");
    } finally {
      setModalLoading(false);
    }
  }

  async function confirmAction() {
    if (!pendingAction || !hostID) return;
    setActionBusy(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/docker/action`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            resource: pendingAction.container.id,
            action: pendingAction.action,
          }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Container action failed");
      toast.success(ar ? "تم تنفيذ الإجراء بنجاح" : "Container action completed");
      setPendingAction(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Container action failed");
    } finally {
      setActionBusy(false);
    }
  }

  function renderContainerRows(items: CoolifyContainer[], showAppMeta: boolean) {
    return (
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30 hover:bg-muted/30">
              <TableHead className="ps-4">{ar ? "الاسم" : "Container"}</TableHead>
              <TableHead>{ar ? "الصورة" : "Image"}</TableHead>
              {showAppMeta && <TableHead>{ar ? "التصنيف" : "Type / App ID"}</TableHead>}
              <TableHead>{ar ? "الحالة" : "Status"}</TableHead>
              <TableHead>{ar ? "المنافذ" : "Ports"}</TableHead>
              <TableHead className="pe-4 text-end">{ar ? "إجراءات" : "Actions"}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => {
              const isUp = item.status.toLowerCase().includes("up");
              return (
                <TableRow key={item.id}>
                  <TableCell className="ps-4" dir="ltr">
                    <p className="font-medium">{item.name}</p>
                    <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {item.id.slice(0, 12)}
                    </p>
                  </TableCell>
                  <TableCell className="max-w-52 truncate font-mono text-xs text-muted-foreground" dir="ltr">
                    {item.image}
                  </TableCell>
                  {showAppMeta && (
                    <TableCell className="font-mono text-xs text-muted-foreground" dir="ltr">
                      {[item.service_type, item.application_id ? `app:${item.application_id}` : ""]
                        .filter(Boolean)
                        .join(" · ") || "managed"}
                    </TableCell>
                  )}
                  <TableCell className="text-xs">
                    <span
                      className={
                        isUp
                          ? "font-medium text-emerald-700 dark:text-emerald-400"
                          : "text-muted-foreground"
                      }
                    >
                      {item.status}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-40 truncate font-mono text-xs text-muted-foreground tabular-nums" dir="ltr">
                    {item.ports || "—"}
                  </TableCell>
                  <TableCell className="pe-4 text-end">
                    <div className="flex flex-wrap justify-end gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={modalLoading}
                        onClick={() => void openInspect(item)}
                      >
                        <Eye className="size-3.5" />
                        {ar ? "فحص" : "Inspect"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={modalLoading}
                        onClick={() => void openLogs(item)}
                      >
                        <FileText className="size-3.5" />
                        {ar ? "السجلات" : "Logs"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setPendingAction({
                            container: item,
                            action: isUp ? "restart" : "start",
                          })
                        }
                      >
                        {isUp ? <RotateCcw className="size-3.5" /> : <Play className="size-3.5" />}
                        {isUp ? (ar ? "إعادة تشغيل" : "Restart") : ar ? "تشغيل" : "Start"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        disabled={!isUp}
                        onClick={() => setPendingAction({ container: item, action: "stop" })}
                      >
                        <Square className="size-3.5" />
                        {ar ? "إيقاف" : "Stop"}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );
  }

  const isAgentOffline =
    selectedHost?.connection_type === "agent" && !selectedHost.agent_online;

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="coolify"
        title={ar ? "إدارة Coolify والتطبيقات" : "Coolify & managed apps"}
        description={
          ar
            ? "اكتشاف مكونات Coolify الأساسية وحاويات التطبيقات المدارة وسجلاتها"
            : "Detect Coolify control-plane containers, proxy health and coolify.managed deployments"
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
            <Rocket className="size-8 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {ar ? "منصة Coolify غير مكتشفة على هذا الجهاز" : "Coolify is not detected on this device"}
              </p>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "لم يتم العثور على مجلد /data/coolify أو حاويات موسومة بـ coolify.managed."
                  : "Neither /data/coolify nor Coolify-labeled Docker containers were found."}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : data ? (
        <div className="space-y-4">
          {data.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              {data.warnings.join(" · ")}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 pb-1">
                <CardDescription>{ar ? "التثبيت" : "Installation"}</CardDescription>
              </CardHeader>
              <CardContent className="px-4">
                <p className="text-xl font-semibold text-emerald-700 dark:text-emerald-400">
                  {ar ? "مكتشف" : "Detected"}
                </p>
                <p className="mt-1 font-mono text-xs text-muted-foreground" dir="ltr">
                  /data/coolify: {data.data_dir_present ? "present" : "missing"}
                </p>
              </CardContent>
            </Card>

            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 pb-1">
                <CardDescription>{ar ? "حالة الوكيل (Proxy)" : "Coolify proxy"}</CardDescription>
              </CardHeader>
              <CardContent className="px-4">
                <p
                  className={`text-xl font-semibold ${
                    data.proxy_running
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-destructive"
                  }`}
                >
                  {data.proxy_running ? (ar ? "نشط" : "Running") : ar ? "متوقف" : "Stopped"}
                </p>
                <p className="mt-1 font-mono text-xs text-muted-foreground">coolify-proxy</p>
              </CardContent>
            </Card>

            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 pb-1">
                <CardDescription>{ar ? "حاويات النواة" : "Core containers"}</CardDescription>
              </CardHeader>
              <CardContent className="px-4">
                <p className="text-2xl font-semibold tabular-nums">
                  {data.core_containers.length}
                </p>
              </CardContent>
            </Card>

            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 pb-1">
                <CardDescription>{ar ? "التطبيقات المدارة" : "Managed apps"}</CardDescription>
              </CardHeader>
              <CardContent className="px-4">
                <p className="text-2xl font-semibold tabular-nums">
                  {data.managed_containers.length}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card className="shadow-none">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle className="flex items-center gap-2 text-base">
                <Rocket className="size-4 text-muted-foreground" />
                {ar ? "مكونات Coolify الأساسية" : "Coolify core stack"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "لوحة Coolify، الوكيل العكسي، قاعدة البيانات وRedis"
                  : "Core Coolify control plane, Traefik proxy, database and Redis services"}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {data.core_containers.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  {ar ? "لا توجد حاويات أساسية لـ Coolify." : "No Coolify core containers running."}
                </p>
              ) : (
                renderContainerRows(data.core_containers, false)
              )}
            </CardContent>
          </Card>

          <Card className="shadow-none">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle className="flex items-center gap-2 text-base">
                <Boxes className="size-4 text-muted-foreground" />
                {ar ? "التطبيقات والخدمات المدارة" : "Managed deployments & services"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "الحاويات الموسومة بـ coolify.managed=true"
                  : "Containers tagged with coolify.managed=true"}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {data.managed_containers.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  {ar
                    ? "لا توجد تطبيقات منشورة حالياً عبر Coolify."
                    : "No Coolify-managed application containers detected."}
                </p>
              ) : (
                renderContainerRows(data.managed_containers, true)
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <ConfirmActionDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open && !actionBusy) setPendingAction(null);
        }}
        title={ar ? "تأكيد إجراء الحاوية" : "Confirm container action"}
        description={
          pendingAction
            ? ar
              ? `هل تريد ${
                  pendingAction.action === "stop"
                    ? "إيقاف"
                    : pendingAction.action === "restart"
                      ? "إعادة تشغيل"
                      : "تشغيل"
                } الحاوية ${pendingAction.container.name}؟`
              : `Are you sure you want to ${pendingAction.action} ${pendingAction.container.name}?`
            : ""
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "تنفيذ" : "Confirm"}
        busy={actionBusy}
        onConfirm={() => void confirmAction()}
      />

      <Dialog open={inspectDialog !== null} onOpenChange={(open) => !open && setInspectDialog(null)}>
        <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {ar ? "فحص الحاوية" : "Container inspect"} · {inspectDialog?.name}
            </DialogTitle>
            <DialogDescription>
              {ar ? "الحالة والإعدادات الأساسية للحاوية" : "Runtime summary and restart metadata"}
            </DialogDescription>
          </DialogHeader>
          <pre
            className="max-h-[55dvh] overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-5"
            dir="ltr"
          >
            {inspectDialog?.content || "—"}
          </pre>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInspectDialog(null)}>
              {ar ? "إغلاق" : "Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={logsDialog !== null} onOpenChange={(open) => !open && setLogsDialog(null)}>
        <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {ar ? "سجلات الحاوية" : "Container logs"} · {logsDialog?.name}
            </DialogTitle>
            <DialogDescription>{ar ? "آخر 120 سطراً" : "Latest 120 lines"}</DialogDescription>
          </DialogHeader>
          <pre
            className="max-h-[60dvh] overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-5"
            dir="ltr"
          >
            {logsDialog?.content || "—"}
          </pre>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLogsDialog(null)}>
              {ar ? "إغلاق" : "Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
