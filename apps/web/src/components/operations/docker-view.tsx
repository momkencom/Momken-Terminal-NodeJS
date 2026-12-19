"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Boxes, Eye, FileText, Folder, Play, RotateCcw, Search, Square, Terminal } from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { LiveLogDialog } from "@/components/operations/live-log-dialog";
import {
  OperationDeviceBar,
  OperationErrorState,
  OperationNoHostState,
} from "@/components/operations/operation-device-bar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import { isDatabaseContainer } from "@/lib/container-classification";
import { resolveOperationHostID } from "@/lib/operation-host";
import { useLocale } from "@/lib/preferences";

type Container = {
  id: string;
  image: string;
  name: string;
  status: string;
  ports: string;
};

type SnapshotResponse = {
  collected_at: string;
  containers: Container[];
  warnings: string[];
};

type PendingAction = { container: Container; action: "start" | "stop" | "restart" } | null;

export function DockerView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hosts, preferredDeviceHost } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);

  const [containers, setContainers] = useState<Container[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | "running" | "stopped" | "databases">("all");
  const [query, setQuery] = useState("");

  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [inspectDialog, setInspectDialog] = useState<{ name: string; content: string } | null>(null);
  const [logsDialog, setLogsDialog] = useState<{ id: string; name: string } | null>(null);
  const [modalLoading, setModalLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!hostID) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/monitoring`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as SnapshotResponse & {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setContainers(body.containers ?? []);
      setWarnings(body.warnings ?? []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Docker inspection unavailable");
      setContainers([]);
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  async function openInspect(container: Container) {
    if (!hostID) return;
    setModalLoading(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/docker/${encodeURIComponent(container.id)}/inspect`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as { inspect?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not inspect container");
      setInspectDialog({ name: container.name, content: body.inspect ?? "" });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Inspect failed");
    } finally {
      setModalLoading(false);
    }
  }

  function openLogs(container: Container) {
    if (!hostID) return;
    setLogsDialog({ id: container.id, name: container.name });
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
      if (!response.ok) throw new Error(body.error || "Docker action failed");
      toast.success(ar ? "تم تنفيذ إجراء الحاوية" : "Container action completed");
      setPendingAction(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Docker action failed");
    } finally {
      setActionBusy(false);
    }
  }

  const runningCount = useMemo(
    () => containers.filter((item) => item.status.toLowerCase().includes("up")).length,
    [containers],
  );
  const stoppedCount = containers.length - runningCount;
  const dbCount = useMemo(() => containers.filter(isDatabaseContainer).length, [containers]);

  const filteredContainers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return containers.filter((item) => {
      const isUp = item.status.toLowerCase().includes("up");
      if (filter === "running" && !isUp) return false;
      if (filter === "stopped" && isUp) return false;
      if (filter === "databases" && !isDatabaseContainer(item)) return false;
      if (!q) return true;
      return `${item.name} ${item.image} ${item.id} ${item.ports}`.toLowerCase().includes(q);
    });
  }, [containers, filter, query]);

  const isAgentOffline =
    selectedHost?.connection_type === "agent" && !selectedHost.agent_online;

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="docker"
        title={ar ? "إدارة حاويات Docker" : "Docker containers"}
        description={
          ar
            ? "استعراض الحاويات والصور والمنافذ والسجلات مع تأكيد الإجراءات التشغيلية"
            : "Inspect containers, images, published ports and logs with confirmed lifecycle actions"
        }
        hosts={hosts}
        hostID={hostID}
        selectedHost={selectedHost}
        locale={locale}
        loading={loading}
        onSelectHost={(next) => {
          setContainers([]);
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
      ) : (
        <div className="space-y-4">
          {warnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              {warnings.join(" · ")}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: ar ? "إجمالي الحاويات" : "Total containers", value: containers.length },
              { label: ar ? "قيد التشغيل" : "Running", value: runningCount },
              { label: ar ? "متوقفة" : "Stopped", value: stoppedCount },
              { label: ar ? "قواعد بيانات" : "Databases", value: dbCount },
            ].map((stat) => (
              <Card key={stat.label} className="py-3 shadow-none">
                <CardHeader className="px-4 pb-1">
                  <CardDescription>{stat.label}</CardDescription>
                </CardHeader>
                <CardContent className="px-4">
                  <p className="text-2xl font-semibold tabular-nums">
                    {loading && containers.length === 0 ? "—" : stat.value}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="shadow-none">
            <CardHeader className="gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Boxes className="size-4 text-muted-foreground" />
                  {ar ? "الحاويات المكتشفة" : "Discovered containers"}
                </CardTitle>
                <CardDescription>
                  {filteredContainers.length} {ar ? "حاوية" : "container(s)"}
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg bg-muted/50 p-1">
                  {(
                    [
                      { id: "all", en: "All", ar: "الكل" },
                      { id: "running", en: "Running", ar: "نشطة" },
                      { id: "stopped", en: "Stopped", ar: "متوقفة" },
                      { id: "databases", en: "Databases", ar: "قواعد البيانات" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilter(tab.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                        filter === tab.id
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {ar ? tab.ar : tab.en}
                    </button>
                  ))}
                </div>
                <div className="relative w-full sm:w-56">
                  <Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" />
                  <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={ar ? "ابحث بالاسم أو الصورة…" : "Filter name or image…"}
                    className="h-9 ps-8 text-xs"
                  />
                </div>
                <Link
                  href={`/terminal?host=${encodeURIComponent(hostID)}`}
                  className={buttonVariants({ variant: "outline", size: "sm", className: "h-9 gap-1.5 text-xs" })}
                >
                  <Terminal className="size-3.5" />
                  {ar ? "الطرفية" : "Terminal"}
                </Link>
                <Link
                  href={`/files?host=${encodeURIComponent(hostID)}`}
                  className={buttonVariants({ variant: "outline", size: "sm", className: "h-9 gap-1.5 text-xs" })}
                >
                  <Folder className="size-3.5" />
                  {ar ? "الملفات" : "Files"}
                </Link>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {loading && containers.length === 0 ? (
                <div className="space-y-2 p-4">
                  {[1, 2, 3, 4].map((row) => (
                    <Skeleton key={row} className="h-12 w-full" />
                  ))}
                </div>
              ) : filteredContainers.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  {ar
                    ? "لا توجد حاويات مطابقة أو أن Docker غير متاح على هذا الجهاز."
                    : "No matching containers found or Docker is unavailable on this host."}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableHead className="ps-4">{ar ? "الحاوية" : "Container"}</TableHead>
                        <TableHead>{ar ? "الصورة" : "Image"}</TableHead>
                        <TableHead>{ar ? "الحالة" : "Status"}</TableHead>
                        <TableHead>{ar ? "المنافذ" : "Ports"}</TableHead>
                        <TableHead className="pe-4 text-end">{ar ? "إجراءات" : "Actions"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredContainers.map((item) => {
                        const isUp = item.status.toLowerCase().includes("up");
                        return (
                          <TableRow key={item.id}>
                            <TableCell className="ps-4">
                              <p className="font-medium">{item.name}</p>
                              <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                {item.id.slice(0, 12)}
                              </p>
                            </TableCell>
                            <TableCell className="max-w-52 truncate font-mono text-xs text-muted-foreground">
                              {item.image}
                            </TableCell>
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
                            <TableCell className="max-w-44 truncate font-mono text-xs text-muted-foreground tabular-nums">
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
                                  {isUp ? (
                                    <RotateCcw className="size-3.5" />
                                  ) : (
                                    <Play className="size-3.5" />
                                  )}
                                  {isUp
                                    ? ar
                                      ? "إعادة تشغيل"
                                      : "Restart"
                                    : ar
                                      ? "تشغيل"
                                      : "Start"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-destructive"
                                  disabled={!isUp}
                                  onClick={() =>
                                    setPendingAction({ container: item, action: "stop" })
                                  }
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
              )}
            </CardContent>
          </Card>
        </div>
      )}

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

      {logsDialog && hostID && (
        <LiveLogDialog
          key={`${hostID}:${logsDialog.id}`}
          open={true}
          onOpenChange={(open) => {
            if (!open) setLogsDialog(null);
          }}
          title={`${ar ? "سجلات الحاوية" : "Container logs"} · ${logsDialog.name}`}
          downloadName={`docker-${logsDialog.name}`}
          locale={locale}
          fetchLogs={async (tail) => {
            const response = await fetch(
              `/api/v1/hosts/${encodeURIComponent(hostID)}/docker/${encodeURIComponent(logsDialog.id)}/logs?tail=${tail}`,
              { cache: "no-store" },
            );
            const body = (await response.json().catch(() => ({}))) as {
              logs?: string;
              error?: string;
            };
            if (!response.ok) throw new Error(body.error || "Could not load container logs");
            return body.logs ?? "";
          }}
        />
      )}
    </div>
  );
}
