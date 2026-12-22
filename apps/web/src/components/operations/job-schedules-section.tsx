"use client";

import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  History,
  Pencil,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { Host } from "@/components/workspace-context";

type TemplateOption = {
  id: string;
  name: string;
  command: string;
  default_environment: "development" | "staging" | "production";
};

type JobSchedule = {
  id: string;
  name: string;
  template_id: string | null;
  command: string;
  host_ids: string[];
  cadence_type: "interval_minutes" | "daily" | "weekly";
  interval_minutes: number | null;
  time_of_day: string | null;
  day_of_week: number | null;
  environment: "development" | "staging" | "production";
  timeout_seconds: number;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  last_status: string | null;
  last_batch_id: string | null;
};

type ScheduleRun = {
  id: string;
  host_id: string;
  command: string;
  status: string;
  output: string;
  exit_code: number;
  error: string;
  started_at: string;
  finished_at: string | null;
};

const CUSTOM_TEMPLATE = "__custom__";
const WEEKDAYS = [
  { value: "0", en: "Sunday", ar: "الأحد" },
  { value: "1", en: "Monday", ar: "الاثنين" },
  { value: "2", en: "Tuesday", ar: "الثلاثاء" },
  { value: "3", en: "Wednesday", ar: "الأربعاء" },
  { value: "4", en: "Thursday", ar: "الخميس" },
  { value: "5", en: "Friday", ar: "الجمعة" },
  { value: "6", en: "Saturday", ar: "السبت" },
] as const;

function formatCadence(s: JobSchedule, ar: boolean): string {
  if (s.cadence_type === "interval_minutes") {
    return ar
      ? `كل ${s.interval_minutes ?? 60} دقيقة`
      : `Every ${s.interval_minutes ?? 60} min`;
  }
  if (s.cadence_type === "daily") {
    return ar
      ? `يومياً الساعة ${s.time_of_day ?? "03:00"} UTC`
      : `Daily at ${s.time_of_day ?? "03:00"} UTC`;
  }
  const day = WEEKDAYS.find((d) => Number(d.value) === (s.day_of_week ?? 1));
  return ar
    ? `أسبوعياً (${day?.ar ?? "الاثنين"}) ${s.time_of_day ?? "03:00"} UTC`
    : `Weekly (${day?.en ?? "Monday"}) at ${s.time_of_day ?? "03:00"} UTC`;
}

export function JobSchedulesSection({
  locale,
  hosts,
  templates,
  liveSyncNonce = 0,
}: {
  locale: "ar" | "en";
  hosts: Host[];
  templates: TemplateOption[];
  liveSyncNonce?: number;
}) {
  const ar = locale === "ar";
  const hostNameById = useMemo(() => new Map(hosts.map((h) => [h.id, h.name])), [hosts]);

  const [schedules, setSchedules] = useState<JobSchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<JobSchedule | null>(null);
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState(CUSTOM_TEMPLATE);
  const [command, setCommand] = useState("");
  const [selectedHostIds, setSelectedHostIds] = useState<string[]>([]);
  const [cadenceType, setCadenceType] = useState<"interval_minutes" | "daily" | "weekly">("interval_minutes");
  const [intervalMinutes, setIntervalMinutes] = useState("60");
  const [timeOfDay, setTimeOfDay] = useState("03:00");
  const [dayOfWeek, setDayOfWeek] = useState("1");
  const [environment, setEnvironment] = useState<"development" | "staging" | "production">("development");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<JobSchedule | null>(null);
  const [historyTarget, setHistoryTarget] = useState<JobSchedule | null>(null);
  const [runs, setRuns] = useState<ScheduleRun[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);

  const loadSchedules = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/job-schedules", { cache: "no-store" });
      if (!response.ok) return;
      const rows = (await response.json()) as JobSchedule[];
      setSchedules(Array.isArray(rows) ? rows : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadSchedules());
  }, [loadSchedules, liveSyncNonce]);

  useEffect(() => {
    if (!historyTarget || liveSyncNonce === 0) return;
    let cancelled = false;
    fetch(`/api/v1/job-schedules/${encodeURIComponent(historyTarget.id)}/runs`, {
      cache: "no-store",
    })
      .then(async (res) => (res.ok ? ((await res.json()) as ScheduleRun[]) : null))
      .then((items) => {
        if (!cancelled && Array.isArray(items)) {
          setRuns(items);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [historyTarget, liveSyncNonce]);

  function openCreate() {
    setEditing(null);
    setName("");
    setTemplateId(CUSTOM_TEMPLATE);
    setCommand("");
    setSelectedHostIds(hosts[0] ? [hosts[0].id] : []);
    setCadenceType("interval_minutes");
    setIntervalMinutes("60");
    setTimeOfDay("03:00");
    setDayOfWeek("1");
    setEnvironment("development");
    setEnabled(true);
    setDialogOpen(true);
  }

  function openEdit(schedule: JobSchedule) {
    setEditing(schedule);
    setName(schedule.name);
    setTemplateId(schedule.template_id ?? CUSTOM_TEMPLATE);
    setCommand(schedule.command);
    setSelectedHostIds(schedule.host_ids);
    setCadenceType(schedule.cadence_type);
    setIntervalMinutes(String(schedule.interval_minutes ?? 60));
    setTimeOfDay(schedule.time_of_day ?? "03:00");
    setDayOfWeek(String(schedule.day_of_week ?? 1));
    setEnvironment(schedule.environment);
    setEnabled(schedule.enabled);
    setDialogOpen(true);
  }

  function handleTemplateChange(nextId: string) {
    setTemplateId(nextId);
    const tpl = templates.find((t) => t.id === nextId);
    if (tpl) {
      setCommand(tpl.command);
      setEnvironment(tpl.default_environment);
      if (!name.trim()) setName(tpl.name);
    }
  }

  function toggleHost(id: string) {
    setSelectedHostIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function saveSchedule(event: FormEvent) {
    event.preventDefault();
    if (selectedHostIds.length === 0) {
      toast.error(ar ? "اختر جهازاً واحداً على الأقل" : "Select at least one target device");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        template_id: templateId !== CUSTOM_TEMPLATE ? templateId : null,
        command,
        host_ids: selectedHostIds,
        cadence_type: cadenceType,
        interval_minutes: cadenceType === "interval_minutes" ? Number.parseInt(intervalMinutes, 10) : null,
        time_of_day: cadenceType !== "interval_minutes" ? timeOfDay : null,
        day_of_week: cadenceType === "weekly" ? Number.parseInt(dayOfWeek, 10) : null,
        environment,
        timeout_seconds: 60,
        enabled,
      };
      const url = editing
        ? `/api/v1/job-schedules/${encodeURIComponent(editing.id)}`
        : "/api/v1/job-schedules";
      const response = await fetch(url, {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!response.ok) throw new Error(body.error ?? body.message ?? "Could not save schedule");
      toast.success(editing ? (ar ? "تم تحديث الجدولة" : "Schedule updated") : (ar ? "تم إنشاء الجدولة" : "Schedule created"));
      setDialogOpen(false);
      await loadSchedules();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(schedule: JobSchedule, nextEnabled: boolean) {
    setBusyId(schedule.id);
    try {
      const response = await fetch(`/api/v1/job-schedules/${encodeURIComponent(schedule.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (!response.ok) throw new Error("Could not update schedule");
      await loadSchedules();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyId("");
    }
  }

  async function runNow(schedule: JobSchedule) {
    setBusyId(schedule.id);
    try {
      const response = await fetch(`/api/v1/job-schedules/${encodeURIComponent(schedule.id)}/run`, {
        method: "POST",
      });
      if (!response.ok) throw new Error("Could not run schedule");
      toast.success(ar ? "تم تشغيل المهمة المجدولة فوراً" : "Scheduled job triggered");
      await loadSchedules();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Run failed");
    } finally {
      setBusyId("");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      const response = await fetch(`/api/v1/job-schedules/${encodeURIComponent(deleteTarget.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("Could not delete schedule");
      setDeleteTarget(null);
      toast.success(ar ? "تم حذف الجدولة" : "Schedule deleted");
      await loadSchedules();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusyId("");
    }
  }

  async function openHistory(schedule: JobSchedule) {
    setHistoryTarget(schedule);
    setLoadingRuns(true);
    setRuns([]);
    try {
      const response = await fetch(`/api/v1/job-schedules/${encodeURIComponent(schedule.id)}/runs`, {
        cache: "no-store",
      });
      if (response.ok) {
        const items = (await response.json()) as ScheduleRun[];
        setRuns(Array.isArray(items) ? items : []);
      }
    } finally {
      setLoadingRuns(false);
    }
  }

  return (
    <Card className="rounded-2xl border-border bg-card shadow-none">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarClock className="size-4 text-muted-foreground" />
            {ar ? "المهام المجدولة" : "Scheduled jobs"}
          </CardTitle>
          <CardDescription>
            {ar
              ? "جدوِل تنفيذ قوالب الأوامر أو النصوص البرمجية دورياً على أجهزة محددة مع سجل تشغيل كامل."
              : "Run job templates or commands automatically on a recurring interval, daily, or weekly schedule."}
          </CardDescription>
        </div>
        <Button size="sm" onClick={openCreate} disabled={hosts.length === 0}>
          <Plus className="size-4" data-icon="inline-start" />
          {ar ? "جدولة جديدة" : "New schedule"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {loading ? (
          <p className="text-sm text-muted-foreground">{ar ? "جارٍ التحميل…" : "Loading…"}</p>
        ) : schedules.length === 0 ? (
          <p className="rounded-xl border border-dashed py-6 text-center text-sm text-muted-foreground">
            {ar ? "لا توجد مهام مجدولة بعد." : "No recurring job schedules configured yet."}
          </p>
        ) : (
          schedules.map((schedule) => (
            <div
              key={schedule.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="text-sm font-medium">{schedule.name}</p>
                  <span className="text-xs text-muted-foreground" aria-hidden="true">·</span>
                  <span className="text-xs text-muted-foreground">{formatCadence(schedule, ar)}</span>
                  <span className="text-xs text-muted-foreground" aria-hidden="true">·</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {schedule.host_ids.length} {ar ? "جهاز" : "device(s)"}
                  </span>
                  {schedule.last_status && (
                    <>
                      <span className="text-xs text-muted-foreground" aria-hidden="true">·</span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                          schedule.last_status === "ok" ? "text-[#10a37f]" : "text-destructive"
                        }`}
                      >
                        <span
                          className={`size-1.5 rounded-full ${
                            schedule.last_status === "ok" ? "bg-[#10a37f]" : "bg-destructive"
                          }`}
                          aria-hidden="true"
                        />
                        {schedule.last_status}
                      </span>
                    </>
                  )}
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                  {schedule.command}
                </p>
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  {ar ? "التشغيل القادم: " : "Next run: "}
                  {schedule.next_run_at
                    ? new Date(schedule.next_run_at).toLocaleString(ar ? "ar-EG" : "en-US")
                    : ar
                      ? "متوقف"
                      : "Paused"}
                  {schedule.last_run_at
                    ? ` · ${ar ? "آخر تشغيل: " : "Last run: "}${new Date(schedule.last_run_at).toLocaleString(ar ? "ar-EG" : "en-US")}`
                    : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Switch
                  checked={schedule.enabled}
                  disabled={busyId === schedule.id}
                  onCheckedChange={(checked) => void toggleEnabled(schedule, checked)}
                  aria-label={ar ? "تفعيل الجدولة" : "Toggle schedule"}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyId === schedule.id}
                  onClick={() => void runNow(schedule)}
                >
                  <Play className="size-3.5" data-icon="inline-start" />
                  {ar ? "تشغيل" : "Run now"}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => void openHistory(schedule)}
                  aria-label={ar ? "سجل التشغيل" : "Run history"}
                >
                  <History className="size-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => openEdit(schedule)}
                  aria-label={ar ? "تعديل" : "Edit schedule"}
                >
                  <Pencil className="size-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => setDeleteTarget(schedule)}
                  aria-label={ar ? "حذف" : "Delete schedule"}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
          ))
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent dir={ar ? "rtl" : "ltr"} className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editing ? (ar ? "تعديل الجدولة" : "Edit schedule") : (ar ? "جدولة مهمة جديدة" : "New scheduled job")}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? "اختر قالباً محفوظاً أو اكتب أمراً وحدد الأجهزة المستهدفة والتكرار."
                : "Select a saved template or enter a command, choose target devices, and configure cadence."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void saveSchedule(e)} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sched-name">{ar ? "الاسم" : "Name"}</Label>
                <Input
                  id="sched-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={80}
                  required
                  placeholder={ar ? "فحص القرص اليومي" : "Daily disk check"}
                />
              </div>
              <div className="space-y-1.5">
                <Label>{ar ? "قالب محفوظ" : "Template"}</Label>
                <Select value={templateId} onValueChange={(v) => handleTemplateChange(v ?? CUSTOM_TEMPLATE)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={CUSTOM_TEMPLATE}>{ar ? "أمر مخصص" : "Custom command"}</SelectItem>
                    {templates.map((tpl) => (
                      <SelectItem key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sched-cmd">{ar ? "الأمر" : "Command"}</Label>
              <Textarea
                id="sched-cmd"
                rows={3}
                dir="ltr"
                required
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                className="font-mono text-xs"
                placeholder="df -h && free -m"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{ar ? "التكرار" : "Cadence"}</Label>
                <Select
                  value={cadenceType}
                  onValueChange={(v) =>
                    setCadenceType((v as "interval_minutes" | "daily" | "weekly") ?? "interval_minutes")
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="interval_minutes">{ar ? "كل فترة (دقائق)" : "Interval (minutes)"}</SelectItem>
                    <SelectItem value="daily">{ar ? "يومياً" : "Daily (UTC)"}</SelectItem>
                    <SelectItem value="weekly">{ar ? "أسبوعياً" : "Weekly (UTC)"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {cadenceType === "interval_minutes" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="sched-interval">{ar ? "كل (دقيقة)" : "Every (min)"}</Label>
                  <Input
                    id="sched-interval"
                    type="number"
                    min={5}
                    max={10080}
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(e.target.value)}
                    dir="ltr"
                    className="font-mono"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="sched-time">{ar ? "الوقت (UTC)" : "Time (UTC)"}</Label>
                  <Input
                    id="sched-time"
                    type="time"
                    value={timeOfDay}
                    onChange={(e) => setTimeOfDay(e.target.value)}
                    dir="ltr"
                    className="font-mono"
                  />
                </div>
              )}

              {cadenceType === "weekly" ? (
                <div className="space-y-1.5">
                  <Label>{ar ? "اليوم" : "Day"}</Label>
                  <Select value={dayOfWeek} onValueChange={(v) => setDayOfWeek(v ?? "1")}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WEEKDAYS.map((day) => (
                        <SelectItem key={day.value} value={day.value}>
                          {ar ? day.ar : day.en}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label>{ar ? "البيئة" : "Environment"}</Label>
                  <Select
                    value={environment}
                    onValueChange={(v) =>
                      setEnvironment((v as "development" | "staging" | "production") ?? "development")
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="development">development</SelectItem>
                      <SelectItem value="staging">staging</SelectItem>
                      <SelectItem value="production">production</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>{ar ? "الأجهزة المستهدفة" : "Target devices"}</Label>
              <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border p-2.5">
                {hosts.map((host) => (
                  <label key={host.id} className="flex cursor-pointer items-center gap-2 text-xs">
                    <Checkbox
                      checked={selectedHostIds.includes(host.id)}
                      onCheckedChange={() => toggleHost(host.id)}
                    />
                    <span className="font-medium">{host.name}</span>
                    <span className="font-mono text-muted-foreground">{host.hostname}</span>
                  </label>
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" disabled={saving || !name.trim() || !command.trim()}>
                {saving ? (ar ? "جارٍ الحفظ…" : "Saving…") : (ar ? "حفظ الجدولة" : "Save schedule")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={historyTarget !== null} onOpenChange={(open) => { if (!open) setHistoryTarget(null); }}>
        <DialogContent dir={ar ? "rtl" : "ltr"} className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {ar ? "سجل تشغيل الجدولة" : "Schedule run history"}
              {historyTarget ? ` · ${historyTarget.name}` : ""}
            </DialogTitle>
          </DialogHeader>
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {loadingRuns ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{ar ? "جارٍ التحميل…" : "Loading…"}</p>
            ) : runs.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {ar ? "لا توجد عمليات تشغيل مسجلة بعد." : "No runs recorded for this schedule yet."}
              </p>
            ) : (
              runs.map((run) => (
                <div key={run.id} className="space-y-1 rounded-lg border p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{hostNameById.get(run.host_id) ?? run.host_id}</span>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium ${
                          run.status === "finished" && run.exit_code === 0 ? "text-[#10a37f]" : "text-destructive"
                        }`}
                      >
                        <span
                          className={`size-1.5 rounded-full ${
                            run.status === "finished" && run.exit_code === 0 ? "bg-[#10a37f]" : "bg-destructive"
                          }`}
                          aria-hidden="true"
                        />
                        {run.status} (exit {run.exit_code})
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {new Date(run.started_at).toLocaleString(ar ? "ar-EG" : "en-US")}
                      </span>
                    </div>
                  </div>
                  {(run.error || run.output) && (
                    <pre
                      dir="ltr"
                      className="max-h-28 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 font-mono text-[11px]"
                    >
                      {run.error || run.output}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title={ar ? "حذف المهمة المجدولة؟" : "Delete scheduled job?"}
        description={
          ar
            ? `سيتم إيقاف وحذف ${deleteTarget?.name ?? ""} نهائياً.`
            : `${deleteTarget?.name ?? "This schedule"} will stop running and be removed.`
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "حذف" : "Delete"}
        busy={Boolean(busyId)}
        onConfirm={() => void confirmDelete()}
      />
    </Card>
  );
}
