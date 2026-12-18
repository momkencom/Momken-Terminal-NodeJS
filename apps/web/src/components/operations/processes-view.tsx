"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Cpu, Pause, Play, Search, XCircle } from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import {
  OperationDeviceBar,
  OperationErrorState,
  OperationNoHostState,
} from "@/components/operations/operation-device-bar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

type ExtendedProcess = {
  pid: number;
  ppid: number;
  user: string;
  state: string;
  cpu_percent: number;
  memory_percent: number;
  elapsed: string;
  command: string;
};

export function ProcessesView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hosts, preferredDeviceHost } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);

  const [processes, setProcesses] = useState<ExtendedProcess[]>([]);
  const [collectedAt, setCollectedAt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [paused, setPaused] = useState(false);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"cpu" | "memory" | "pid">("cpu");
  const [signalTarget, setSignalTarget] = useState<{
    process: ExtendedProcess;
    signal: "SIGTERM" | "SIGHUP";
  } | null>(null);
  const [signalBusy, setSignalBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!hostID) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/processes`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as {
        collected_at?: string;
        processes?: ExtendedProcess[];
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setProcesses(body.processes ?? []);
      setCollectedAt(body.collected_at ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load process table");
      setProcesses([]);
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  useEffect(() => {
    if (!hostID || paused) return;
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [hostID, paused, refresh]);

  async function confirmSignal() {
    if (!signalTarget || !hostID) return;
    setSignalBusy(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/processes/signal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pid: signalTarget.process.pid,
            signal: signalTarget.signal,
          }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Signal failed");
      toast.success(
        ar
          ? `تم إرسال ${signalTarget.signal} إلى PID ${signalTarget.process.pid}`
          : `Sent ${signalTarget.signal} to PID ${signalTarget.process.pid}`,
      );
      setSignalTarget(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Signal failed");
    } finally {
      setSignalBusy(false);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = processes.filter((item) =>
      q
        ? `${item.pid} ${item.ppid} ${item.user} ${item.state} ${item.command}`
            .toLowerCase()
            .includes(q)
        : true,
    );
    return matched.slice().sort((a, b) => {
      if (sortBy === "memory") return b.memory_percent - a.memory_percent;
      if (sortBy === "pid") return a.pid - b.pid;
      return b.cpu_percent - a.cpu_percent;
    });
  }, [processes, query, sortBy]);

  const runningCount = useMemo(
    () => processes.filter((p) => p.state.startsWith("R")).length,
    [processes],
  );
  const highCpuCount = useMemo(
    () => processes.filter((p) => p.cpu_percent >= 10).length,
    [processes],
  );
  const totalCpu = useMemo(
    () => processes.reduce((acc, p) => acc + (Number.isFinite(p.cpu_percent) ? p.cpu_percent : 0), 0),
    [processes],
  );

  const isAgentOffline =
    selectedHost?.connection_type === "agent" && !selectedHost.agent_online;

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="processes"
        title={ar ? "إدارة العمليات النشطة" : "Active processes"}
        description={
          ar
            ? "مراقبة العمليات الأعلى استهلاكاً للموارد مع الفرز والبحث وإرسال الإشارات الآمنة"
            : "Live top-60 process inventory sorted by CPU or memory with safe signal controls"
        }
        hosts={hosts}
        hostID={hostID}
        selectedHost={selectedHost}
        locale={locale}
        loading={loading}
        onSelectHost={(next) => {
          setProcesses([]);
          setError("");
          setSelectedHostID(next);
        }}
        onRefresh={() => void refresh()}
        actions={
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 shrink-0 whitespace-nowrap"
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            {paused ? (ar ? "استئناف 5ث" : "Resume 5s") : ar ? "إيقاف التحديث" : "Pause 5s"}
          </Button>
        }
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
              { label: ar ? "العمليات المرصودة" : "Tracked processes", value: String(processes.length) },
              { label: ar ? "قيد التنفيذ (R)" : "Running (R)", value: String(runningCount) },
              { label: ar ? "استهلاك CPU مرتفع" : "High CPU (≥10%)", value: String(highCpuCount) },
              {
                label: ar ? "مجموع CPU المرصود" : "Tracked CPU sum",
                value: `${totalCpu.toFixed(1)}%`,
              },
            ].map((stat) => (
              <Card key={stat.label} className="py-3 shadow-none">
                <CardHeader className="px-4 pb-1">
                  <CardDescription>{stat.label}</CardDescription>
                </CardHeader>
                <CardContent className="px-4">
                  <p className="text-2xl font-semibold tabular-nums">
                    {loading && processes.length === 0 ? "—" : stat.value}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="shadow-none">
            <CardHeader className="gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Cpu className="size-4 text-muted-foreground" />
                  {ar ? "جدول العمليات" : "Process table"}
                </CardTitle>
                <CardDescription className="tabular-nums">
                  {filtered.length} {ar ? "عملية" : "processes"}
                  {collectedAt
                    ? ` · ${new Date(collectedAt).toLocaleTimeString(ar ? "ar-EG" : "en-US")}`
                    : ""}
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg bg-muted/50 p-1">
                  {(
                    [
                      { id: "cpu", en: "Sort CPU", ar: "المعالج" },
                      { id: "memory", en: "Sort RAM", ar: "الذاكرة" },
                      { id: "pid", en: "Sort PID", ar: "PID" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSortBy(tab.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                        sortBy === tab.id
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
                    placeholder={ar ? "ابحث بـ PID أو المستخدم أو الأمر…" : "Search PID, user, command…"}
                    className="h-9 ps-8 text-xs"
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {loading && processes.length === 0 ? (
                <div className="space-y-2 p-4">
                  {[1, 2, 3, 4, 5].map((row) => (
                    <Skeleton key={row} className="h-10 w-full" />
                  ))}
                </div>
              ) : filtered.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  {ar ? "لا توجد عمليات مطابقة." : "No matching processes."}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableHead className="ps-4">PID</TableHead>
                        <TableHead>{ar ? "المستخدم" : "User"}</TableHead>
                        <TableHead>{ar ? "الحالة" : "State"}</TableHead>
                        <TableHead>CPU</TableHead>
                        <TableHead>RAM</TableHead>
                        <TableHead>{ar ? "المدة" : "Elapsed"}</TableHead>
                        <TableHead>{ar ? "الأمر" : "Command"}</TableHead>
                        <TableHead className="pe-4 text-end">{ar ? "إجراء" : "Action"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.map((proc) => (
                        <TableRow key={proc.pid}>
                          <TableCell className="ps-4 font-mono text-xs tabular-nums">
                            {proc.pid}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {proc.user}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{proc.state}</TableCell>
                          <TableCell className="font-mono text-xs font-medium tabular-nums">
                            {proc.cpu_percent.toFixed(1)}%
                          </TableCell>
                          <TableCell className="font-mono text-xs tabular-nums">
                            {proc.memory_percent.toFixed(1)}%
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                            {proc.elapsed}
                          </TableCell>
                          <TableCell className="max-w-md truncate font-mono text-xs" title={proc.command}>
                            {proc.command}
                          </TableCell>
                          <TableCell className="pe-4 text-end">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              disabled={proc.pid <= 1}
                              onClick={() =>
                                setSignalTarget({ process: proc, signal: "SIGTERM" })
                              }
                            >
                              <XCircle className="size-3.5" />
                              SIGTERM
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <ConfirmActionDialog
        open={signalTarget !== null}
        onOpenChange={(open) => {
          if (!open && !signalBusy) setSignalTarget(null);
        }}
        title={ar ? "تأكيد إرسال إشارة للعملية" : "Confirm process signal"}
        description={
          signalTarget
            ? ar
              ? `هل تريد إرسال ${signalTarget.signal} إلى العملية PID ${signalTarget.process.pid} (${signalTarget.process.command})؟`
              : `Send ${signalTarget.signal} to PID ${signalTarget.process.pid} (${signalTarget.process.command})?`
            : ""
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "إرسال الإشارة" : "Send signal"}
        busy={signalBusy}
        onConfirm={() => void confirmSignal()}
      />
    </div>
  );
}
