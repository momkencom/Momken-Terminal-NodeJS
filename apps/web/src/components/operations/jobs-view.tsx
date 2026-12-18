"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BellRing, KeyRound, Play, Square, Terminal } from "lucide-react";
import { toast } from "sonner";
import {
  OperationDeviceBar,
  OperationNoHostState,
} from "@/components/operations/operation-device-bar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspace } from "@/components/workspace-context";
import { buildJobSecretRefs, getJobEligibleSecrets, type JobSecret } from "@/lib/job-secret-bindings";
import { resolveOperationHostID } from "@/lib/operation-host";
import { useLocale } from "@/lib/preferences";

type BackgroundJob = {
  id: string;
  host_id: string;
  command: string;
  status: string;
  output?: string | null;
  exit_code: number;
  error?: string | null;
  started_at: string;
  finished_at?: string | null;
};

type ResourceAlert = {
  id: number;
  key: string;
  metric: string;
  severity: string;
  value: number;
  threshold: number;
  message: string;
  status: "active" | "resolved";
  first_seen_at: string;
  last_seen_at: string;
  resolved_at?: string | null;
};

export function JobsView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hosts, preferredDeviceHost } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);

  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [alerts, setAlerts] = useState<ResourceAlert[]>([]);
  const [secrets, setSecrets] = useState<JobSecret[]>([]);
  const [loading, setLoading] = useState(false);

  const [command, setCommand] = useState("");
  const [environment, setEnvironment] = useState("development");
  const [timeoutSec, setTimeoutSec] = useState("60");
  const [selectedSecrets, setSelectedSecrets] = useState<Record<string, string>>({});
  const [jobBusy, setJobBusy] = useState(false);
  const [expandedJobId, setExpandedJobId] = useState<string>("");

  const eligibleSecrets = useMemo(
    () => getJobEligibleSecrets(secrets, hostID, environment),
    [secrets, hostID, environment],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const requests: Promise<Response>[] = [
        fetch("/api/v1/jobs", { cache: "no-store" }),
        fetch("/api/v1/secrets", { cache: "no-store" }),
      ];
      if (hostID) {
        requests.push(
          fetch(`/api/v1/hosts/${encodeURIComponent(hostID)}/alerts`, { cache: "no-store" }),
        );
      }
      const [jobsRes, secretsRes, alertsRes] = await Promise.all(requests);
      if (jobsRes.ok) {
        const list = (await jobsRes.json().catch(() => [])) as BackgroundJob[];
        setJobs(Array.isArray(list) ? list : []);
      }
      if (secretsRes.ok) {
        const secList = (await secretsRes.json().catch(() => [])) as JobSecret[];
        setSecrets(Array.isArray(secList) ? secList : []);
      }
      if (alertsRes && alertsRes.ok) {
        const alertList = (await alertsRes.json().catch(() => [])) as ResourceAlert[];
        setAlerts(Array.isArray(alertList) ? alertList : []);
      } else if (!hostID) {
        setAlerts([]);
      }
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  useEffect(() => {
    const hasRunning = jobs.some((j) => j.status === "running" || j.status === "stopping");
    if (!hasRunning) return;
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(timer);
  }, [jobs, refresh]);

  async function startJob(event: React.FormEvent) {
    event.preventDefault();
    if (!hostID || !command.trim() || jobBusy) return;
    setJobBusy(true);
    try {
      const timeoutValue = Math.min(Math.max(Number.parseInt(timeoutSec, 10) || 60, 1), 60);
      const secretRefs = buildJobSecretRefs(selectedSecrets, eligibleSecrets);
      const response = await fetch("/api/v1/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host_id: hostID,
          command,
          timeout_seconds: timeoutValue,
          environment,
          secret_refs: secretRefs,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      toast.success(ar ? "تم تشغيل المهمة عن بُعد" : "Remote job started");
      setCommand("");
      setSelectedSecrets({});
      if (body.id) setExpandedJobId(body.id);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not start job");
    } finally {
      setJobBusy(false);
    }
  }

  async function stopJob(id: string) {
    try {
      const response = await fetch(`/api/v1/jobs/${encodeURIComponent(id)}/stop`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not stop job");
      toast.info(ar ? "جارٍ إيقاف المهمة" : "Stopping job");
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not stop job");
    }
  }

  const hostJobs = useMemo(
    () => (hostID ? jobs.filter((j) => j.host_id === hostID) : jobs),
    [jobs, hostID],
  );
  const activeAlerts = useMemo(
    () => alerts.filter((a) => a.status === "active"),
    [alerts],
  );

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="jobs"
        title={ar ? "المهام والتنبيهات" : "Background jobs & alerts"}
        description={
          ar
            ? "تشغيل مهام عن بُعد مع حقن آمن لأسرار الخزنة ومراجعة تنبيهات الموارد"
            : "Run scoped background commands with Vault secret injection and review resource alerts"
        }
        hosts={hosts}
        hostID={hostID}
        selectedHost={selectedHost}
        locale={locale}
        loading={loading}
        onSelectHost={(next) => {
          setAlerts([]);
          setSelectedHostID(next);
        }}
        onRefresh={() => void refresh()}
      />

      {!hostID ? (
        <OperationNoHostState locale={locale} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Terminal className="size-4 text-muted-foreground" />
                  {ar ? "تشغيل مهمة عن بُعد" : "Run remote command job"}
                </CardTitle>
                <CardDescription>
                  {ar
                    ? "يتم تنفيذ الأمر على الجهاز المحدد مع تنقيح قيم الأسرار تلقائياً من المخرجات"
                    : "Executes on the selected host with secret redaction enforced on stored output"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={(e) => void startJob(e)} className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="job-command">{ar ? "الأمر" : "Command"}</Label>
                    <Textarea
                      id="job-command"
                      dir="ltr"
                      rows={3}
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      placeholder="uptime && df -h"
                      className="font-mono text-xs"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>{ar ? "بيئة الأسرار" : "Secret environment"}</Label>
                      <Select
                        value={environment}
                        onValueChange={(value) => {
                          setEnvironment(value ?? "development");
                          setSelectedSecrets({});
                        }}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="development">development</SelectItem>
                          <SelectItem value="staging">staging</SelectItem>
                          <SelectItem value="production">production</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="job-timeout">
                        {ar ? "المهلة (ثوانٍ، حد أقصى 60)" : "Timeout (seconds, max 60)"}
                      </Label>
                      <Input
                        id="job-timeout"
                        type="number"
                        min={1}
                        max={60}
                        value={timeoutSec}
                        onChange={(e) => setTimeoutSec(e.target.value)}
                        className="h-9 font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  {eligibleSecrets.length > 0 && (
                    <div className="space-y-2 rounded-lg border border-border p-3">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <KeyRound className="size-3.5" />
                        {ar ? "حقن أسرار من الخزنة (اختياري)" : "Inject Vault secrets (optional)"}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {eligibleSecrets.map((secret) => {
                          const checked = Boolean(selectedSecrets[secret.id]);
                          const defaultEnvVar = secret.name.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
                          return (
                            <label
                              key={secret.id}
                              className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs"
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(next) => {
                                  setSelectedSecrets((prev) => {
                                    const copy = { ...prev };
                                    if (next) {
                                      copy[secret.id] = defaultEnvVar;
                                    } else {
                                      delete copy[secret.id];
                                    }
                                    return copy;
                                  });
                                }}
                              />
                              <span className="truncate font-mono">{secret.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <Button type="submit" size="sm" disabled={jobBusy || !command.trim()}>
                    <Play className="size-3.5" />
                    {ar ? "تشغيل المهمة" : "Run job"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader className="border-b border-border pb-3">
                <CardTitle className="text-base">
                  {ar ? "سجل المهام للجهاز" : "Job execution history"}
                </CardTitle>
                <CardDescription className="tabular-nums">
                  {hostJobs.length} {ar ? "مهمة" : "job(s)"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 p-4">
                {loading && jobs.length === 0 ? (
                  <div className="space-y-2">
                    <Skeleton className="h-14 w-full" />
                    <Skeleton className="h-14 w-full" />
                  </div>
                ) : hostJobs.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {ar ? "لا توجد مهام مسجلة لهذا الجهاز بعد." : "No background jobs recorded for this device yet."}
                  </p>
                ) : (
                  hostJobs.map((job) => {
                    const expanded = expandedJobId === job.id;
                    const running = job.status === "running";
                    return (
                      <div key={job.id} className="rounded-lg border border-border p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedJobId(expanded ? "" : job.id)}
                            className="min-w-0 flex-1 text-start"
                          >
                            <p className="truncate font-mono text-xs font-medium" dir="ltr">
                              {job.command}
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                              {new Date(job.started_at).toLocaleString(ar ? "ar-EG" : "en-US")} · exit{" "}
                              {job.exit_code}
                            </p>
                          </button>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-medium ${
                                job.status === "finished"
                                  ? "text-emerald-700 dark:text-emerald-400"
                                  : job.status === "failed"
                                    ? "text-destructive"
                                    : "text-muted-foreground"
                              }`}
                            >
                              {job.status}
                            </span>
                            {running && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 text-destructive"
                                onClick={() => void stopJob(job.id)}
                              >
                                <Square className="size-3" />
                                {ar ? "إيقاف" : "Stop"}
                              </Button>
                            )}
                          </div>
                        </div>
                        {expanded && (
                          <pre
                            className="max-h-56 overflow-auto rounded-md bg-muted p-2.5 font-mono text-xs leading-5"
                            dir="ltr"
                          >
                            {job.error || job.output || (ar ? "لا توجد مخرجات." : "No output recorded.")}
                          </pre>
                        )}
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-4 lg:col-span-5">
            <Card className="shadow-none">
              <CardHeader className="border-b border-border pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <BellRing className="size-4 text-muted-foreground" />
                  {ar ? "تنبيهات الموارد" : "Resource alerts"}
                </CardTitle>
                <CardDescription className="tabular-nums">
                  {activeAlerts.length} {ar ? "تنبيه نشط" : "active"} · {alerts.length}{" "}
                  {ar ? "إجمالي" : "total"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 p-4">
                {loading && alerts.length === 0 ? (
                  <div className="space-y-2">
                    <Skeleton className="h-14 w-full" />
                    <Skeleton className="h-14 w-full" />
                  </div>
                ) : alerts.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    {ar
                      ? "لا توجد تنبيهات مسجلة لهذا الجهاز."
                      : "No resource alert events recorded for this host."}
                  </p>
                ) : (
                  alerts.map((alert) => (
                    <div key={alert.id} className="rounded-lg border border-border p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-medium uppercase">{alert.metric}</span>
                        <span
                          className={
                            alert.status === "active"
                              ? "font-medium text-amber-700 dark:text-amber-400"
                              : "text-emerald-700 dark:text-emerald-400"
                          }
                        >
                          {alert.status}
                        </span>
                      </div>
                      <p className="text-xs text-foreground">{alert.message}</p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {new Date(alert.last_seen_at).toLocaleString(ar ? "ar-EG" : "en-US")}
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
