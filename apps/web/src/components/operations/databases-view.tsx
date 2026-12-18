"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Database, FileText, Play, RotateCcw, Search, ShieldCheck, Square } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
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

type PendingAction = { container: Container; action: "start" | "stop" | "restart" } | null;

export function DatabasesView() {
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [logsDialog, setLogsDialog] = useState<{ name: string; content: string } | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!hostID) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/monitoring`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as {
        containers?: Container[];
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setContainers(body.containers ?? []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Database discovery unavailable");
      setContainers([]);
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  async function openLogs(container: Container) {
    if (!hostID) return;
    setLogsLoading(true);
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
      setLogsLoading(false);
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
      if (!response.ok) throw new Error(body.error || "Database container action failed");
      toast.success(ar ? "تم تنفيذ إجراء خدمة قاعدة البيانات" : "Database action completed");
      setPendingAction(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Action failed");
    } finally {
      setActionBusy(false);
    }
  }

  const databases = useMemo(() => {
    const q = query.trim().toLowerCase();
    return containers
      .filter(isDatabaseContainer)
      .filter((item) =>
        q ? `${item.name} ${item.image} ${item.ports}`.toLowerCase().includes(q) : true,
      );
  }, [containers, query]);

  const isAgentOffline =
    selectedHost?.connection_type === "agent" && !selectedHost.agent_online;

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="databases"
        title={ar ? "خدمات قواعد البيانات" : "Databases"}
        description={
          ar
            ? "استعراض حاويات قواعد البيانات المكتشفة وإدارة تشغيلها وسجلاتها دون كشف بيانات الاعتماد"
            : "Inspect detected database containers and manage lifecycle and logs without exposing credentials"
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
          <div className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/20 px-3.5 py-2.5 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-foreground" />
            <span>
              {ar
                ? "يتم التعرف على قواعد البيانات من أسماء وصور الحاويات. لا تُقرأ كلمات المرور ولا تُفتح جلسات SQL تلقائياً."
                : "Database services are identified from container names and images. Credentials are never read and no SQL session is opened automatically."}
            </span>
          </div>

          <Card className="shadow-none">
            <CardHeader className="gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Database className="size-4 text-muted-foreground" />
                  {ar ? "قواعد البيانات المكتشفة" : "Detected database containers"}
                </CardTitle>
                <CardDescription>
                  {databases.length} {ar ? "خدمة" : "service(s)"}
                </CardDescription>
              </div>
              <div className="relative w-full sm:w-56">
                <Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={ar ? "ابحث عن قاعدة بيانات…" : "Filter database…"}
                  className="h-9 ps-8 text-xs"
                />
              </div>
            </CardHeader>
            <CardContent className="space-y-3 pt-4">
              {loading && containers.length === 0 ? (
                <div className="space-y-2">
                  {[1, 2, 3].map((row) => (
                    <Skeleton key={row} className="h-20 w-full rounded-xl" />
                  ))}
                </div>
              ) : databases.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  {ar
                    ? "لم يتم العثور على حاويات قواعد بيانات على هذا الجهاز."
                    : "No database containers detected on this device."}
                </p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {databases.map((item) => {
                    const isUp = item.status.toLowerCase().includes("up");
                    return (
                      <div
                        key={item.id}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-border p-4"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate font-semibold">{item.name}</p>
                            <span
                              className={`text-xs font-medium ${
                                isUp
                                  ? "text-emerald-700 dark:text-emerald-400"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {item.status}
                            </span>
                          </div>
                          <p className="truncate font-mono text-xs text-muted-foreground">
                            {item.image}
                          </p>
                          <p className="font-mono text-xs text-muted-foreground tabular-nums">
                            {ar ? "المنافذ" : "Ports"}: {item.ports || (ar ? "غير منشورة" : "Internal only")}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-3">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={logsLoading}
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
                            onClick={() => setPendingAction({ container: item, action: "stop" })}
                          >
                            <Square className="size-3.5" />
                            {ar ? "إيقاف" : "Stop"}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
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
        title={ar ? "تأكيد إجراء قاعدة البيانات" : "Confirm database container action"}
        description={
          pendingAction
            ? ar
              ? `هل تريد ${
                  pendingAction.action === "stop"
                    ? "إيقاف"
                    : pendingAction.action === "restart"
                      ? "إعادة تشغيل"
                      : "تشغيل"
                } ${pendingAction.container.name}؟ قد تتأثر التطبيقات المتصلة بها.`
              : `Are you sure you want to ${pendingAction.action} ${pendingAction.container.name}? Connected applications may be interrupted.`
            : ""
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "تنفيذ" : "Confirm"}
        busy={actionBusy}
        onConfirm={() => void confirmAction()}
      />

      <Dialog open={logsDialog !== null} onOpenChange={(open) => !open && setLogsDialog(null)}>
        <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {ar ? "سجلات قاعدة البيانات" : "Database logs"} · {logsDialog?.name}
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
