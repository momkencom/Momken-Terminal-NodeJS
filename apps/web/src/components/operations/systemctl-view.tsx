"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Eye, FileText, Play, RotateCw, Search, Settings2, Square } from "lucide-react";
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

type SystemdUnit = {
  unit: string;
  load: string;
  active: string;
  sub: string;
  description: string;
};

type PendingAction = {
  unit: SystemdUnit;
  action: "start" | "stop" | "restart" | "reload";
} | null;

export function SystemctlView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hosts, preferredDeviceHost } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);

  const [units, setUnits] = useState<SystemdUnit[]>([]);
  const [collectedAt, setCollectedAt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | "running" | "failed" | "inactive">("all");
  const [query, setQuery] = useState("");

  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalLoading, setModalLoading] = useState(false);
  const [showDialog, setShowDialog] = useState<{ unit: string; content: string } | null>(null);
  const [logsDialog, setLogsDialog] = useState<{ unit: string; content: string } | null>(null);

  const refresh = useCallback(async () => {
    if (!hostID) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/systemd`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as {
        collected_at?: string;
        units?: SystemdUnit[];
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setUnits(body.units ?? []);
      setCollectedAt(body.collected_at ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load systemd units");
      setUnits([]);
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  async function openShow(unit: SystemdUnit) {
    if (!hostID) return;
    setModalLoading(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/systemd/${encodeURIComponent(unit.unit)}/show`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as { details?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not inspect unit");
      setShowDialog({ unit: unit.unit, content: body.details ?? "" });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Unit inspection failed");
    } finally {
      setModalLoading(false);
    }
  }

  async function openLogs(unit: SystemdUnit) {
    if (!hostID) return;
    setModalLoading(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/systemd/${encodeURIComponent(unit.unit)}/logs?tail=120`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as { logs?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load journal logs");
      setLogsDialog({ unit: unit.unit, content: body.logs ?? "" });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Journal logs failed");
    } finally {
      setModalLoading(false);
    }
  }

  async function confirmAction() {
    if (!pendingAction || !hostID) return;
    setActionBusy(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/systemd/action`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            unit: pendingAction.unit.unit,
            action: pendingAction.action,
          }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "systemd action failed");
      toast.success(
        ar
          ? `تم تنفيذ ${pendingAction.action} للخدمة ${pendingAction.unit.unit}`
          : `Executed ${pendingAction.action} on ${pendingAction.unit.unit}`,
      );
      setPendingAction(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "systemd action failed");
    } finally {
      setActionBusy(false);
    }
  }

  const runningCount = useMemo(
    () => units.filter((u) => u.active === "active" && u.sub === "running").length,
    [units],
  );
  const failedCount = useMemo(
    () => units.filter((u) => u.active === "failed" || u.sub === "failed").length,
    [units],
  );
  const inactiveCount = useMemo(
    () => units.filter((u) => u.active === "inactive").length,
    [units],
  );

  const filteredUnits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return units.filter((u) => {
      const isRunning = u.active === "active" && u.sub === "running";
      const isFailed = u.active === "failed" || u.sub === "failed";
      const isInactive = u.active === "inactive";
      if (filter === "running" && !isRunning) return false;
      if (filter === "failed" && !isFailed) return false;
      if (filter === "inactive" && !isInactive) return false;
      if (!q) return true;
      return `${u.unit} ${u.load} ${u.active} ${u.sub} ${u.description}`.toLowerCase().includes(q);
    });
  }, [units, filter, query]);

  const isAgentOffline =
    selectedHost?.connection_type === "agent" && !selectedHost.agent_online;

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="systemctl"
        title={ar ? "خدمات النظام (Systemctl)" : "Systemctl services"}
        description={
          ar
            ? "استعراض وحدات systemd وفحص خصائصها وسجلات journalctl والتحكم الآمن بها"
            : "Inspect systemd units, service properties, journalctl logs and confirmed lifecycle actions"
        }
        hosts={hosts}
        hostID={hostID}
        selectedHost={selectedHost}
        locale={locale}
        loading={loading}
        onSelectHost={(next) => {
          setUnits([]);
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
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: ar ? "إجمالي الوحدات" : "Loaded units", value: units.length },
              { label: ar ? "قيد التشغيل" : "Running", value: runningCount },
              { label: ar ? "متعطلة (Failed)" : "Failed", value: failedCount },
              { label: ar ? "غير نشطة" : "Inactive", value: inactiveCount },
            ].map((stat) => (
              <Card key={stat.label} className="py-3 shadow-none">
                <CardHeader className="px-4 pb-1">
                  <CardDescription>{stat.label}</CardDescription>
                </CardHeader>
                <CardContent className="px-4">
                  <p className="text-2xl font-semibold tabular-nums">
                    {loading && units.length === 0 ? "—" : stat.value}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="shadow-none">
            <CardHeader className="gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Settings2 className="size-4 text-muted-foreground" />
                  {ar ? "وحدات systemd" : "Systemd service units"}
                </CardTitle>
                <CardDescription className="tabular-nums">
                  {filteredUnits.length} {ar ? "وحدة" : "unit(s)"}
                  {collectedAt
                    ? ` · ${new Date(collectedAt).toLocaleTimeString(ar ? "ar-EG" : "en-US")}`
                    : ""}
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg bg-muted/50 p-1">
                  {(
                    [
                      { id: "all", en: "All", ar: "الكل" },
                      { id: "running", en: "Running", ar: "نشطة" },
                      { id: "failed", en: "Failed", ar: "متعطلة" },
                      { id: "inactive", en: "Inactive", ar: "خاملة" },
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
                    placeholder={ar ? "ابحث باسم الوحدة أو الوصف…" : "Filter unit or description…"}
                    className="h-9 ps-8 text-xs"
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {loading && units.length === 0 ? (
                <div className="space-y-2 p-4">
                  {[1, 2, 3, 4, 5].map((row) => (
                    <Skeleton key={row} className="h-11 w-full" />
                  ))}
                </div>
              ) : filteredUnits.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  {ar
                    ? "لا توجد وحدات مطابقة أو أن systemd غير متاح على هذا الجهاز."
                    : "No matching systemd units found on this host."}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableHead className="ps-4">{ar ? "الوحدة" : "Unit"}</TableHead>
                        <TableHead>{ar ? "التحميل" : "Load"}</TableHead>
                        <TableHead>{ar ? "الحالة" : "Active / Sub"}</TableHead>
                        <TableHead>{ar ? "الوصف" : "Description"}</TableHead>
                        <TableHead className="pe-4 text-end">{ar ? "إجراءات" : "Actions"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredUnits.map((unit) => {
                        const isActive = unit.active === "active";
                        const isFailed = unit.active === "failed" || unit.sub === "failed";
                        return (
                          <TableRow key={unit.unit}>
                            <TableCell className="ps-4 font-mono text-xs font-medium" dir="ltr">
                              {unit.unit}
                            </TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">
                              {unit.load}
                            </TableCell>
                            <TableCell className="font-mono text-xs">
                              <span
                                className={
                                  isFailed
                                    ? "font-medium text-destructive"
                                    : isActive
                                      ? "font-medium text-emerald-700 dark:text-emerald-400"
                                      : "text-muted-foreground"
                                }
                              >
                                {unit.active}/{unit.sub}
                              </span>
                            </TableCell>
                            <TableCell className="max-w-xs truncate text-xs text-muted-foreground" title={unit.description}>
                              {unit.description || "—"}
                            </TableCell>
                            <TableCell className="pe-4 text-end">
                              <div className="flex flex-wrap justify-end gap-1">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={modalLoading}
                                  onClick={() => void openShow(unit)}
                                >
                                  <Eye className="size-3.5" />
                                  {ar ? "خصائص" : "Show"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={modalLoading}
                                  onClick={() => void openLogs(unit)}
                                >
                                  <FileText className="size-3.5" />
                                  {ar ? "السجل" : "Journal"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    setPendingAction({
                                      unit,
                                      action: isActive ? "restart" : "start",
                                    })
                                  }
                                >
                                  {isActive ? (
                                    <RotateCw className="size-3.5" />
                                  ) : (
                                    <Play className="size-3.5" />
                                  )}
                                  {isActive
                                    ? ar
                                      ? "إعادة تشغيل"
                                      : "Restart"
                                    : ar
                                      ? "تشغيل"
                                      : "Start"}
                                </Button>
                                {isActive && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setPendingAction({ unit, action: "reload" })}
                                    >
                                      {ar ? "إعادة تحميل" : "Reload"}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="text-destructive"
                                      onClick={() => setPendingAction({ unit, action: "stop" })}
                                    >
                                      <Square className="size-3.5" />
                                      {ar ? "إيقاف" : "Stop"}
                                    </Button>
                                  </>
                                )}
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
        title={ar ? "تأكيد إجراء الخدمة" : "Confirm systemd action"}
        description={
          pendingAction
            ? ar
              ? `هل تريد تنفيذ (${pendingAction.action}) على الوحدة ${pendingAction.unit.unit}؟`
              : `Are you sure you want to ${pendingAction.action} unit ${pendingAction.unit.unit}?`
            : ""
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "تنفيذ" : "Confirm"}
        busy={actionBusy}
        onConfirm={() => void confirmAction()}
      />

      <Dialog open={showDialog !== null} onOpenChange={(open) => !open && setShowDialog(null)}>
        <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle dir="ltr">
              systemctl show · {showDialog?.unit}
            </DialogTitle>
            <DialogDescription>
              {ar ? "خصائص الوحدة وحالة التنفيذ من systemd" : "Runtime properties and PID status"}
            </DialogDescription>
          </DialogHeader>
          <pre
            className="max-h-[55dvh] overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-5"
            dir="ltr"
          >
            {showDialog?.content || "—"}
          </pre>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDialog(null)}>
              {ar ? "إغلاق" : "Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={logsDialog !== null} onOpenChange={(open) => !open && setLogsDialog(null)}>
        <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle dir="ltr">
              journalctl · {logsDialog?.unit}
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
