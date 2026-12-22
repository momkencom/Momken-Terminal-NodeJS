"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BellRing, LoaderCircle, RotateCcw, Save } from "lucide-react";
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

type ThresholdValues = {
  cpu_percent: number;
  memory_percent: number;
  disk_percent: number;
  load_1m: number;
};

type ThresholdOverride = {
  cpu_percent: number | null;
  memory_percent: number | null;
  disk_percent: number | null;
  load_1m: number | null;
  updated_at: string | null;
};

type ThresholdApiResponse = {
  saved?: ThresholdOverride;
  override?: ThresholdOverride;
  effective: ThresholdValues;
  global?: ThresholdValues;
  defaults: ThresholdValues;
};

export function AlertThresholdsSettings({
  locale,
  hostID,
}: {
  locale: "ar" | "en";
  hostID?: string;
}) {
  const ar = locale === "ar";
  const isHostMode = Boolean(hostID);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState("");

  const [cpu, setCpu] = useState("");
  const [memory, setMemory] = useState("");
  const [disk, setDisk] = useState("");
  const [load1m, setLoad1m] = useState("");
  const [fallback, setFallback] = useState<ThresholdValues>({
    cpu_percent: 85,
    memory_percent: 85,
    disk_percent: 85,
    load_1m: 4,
  });
  const [effective, setEffective] = useState<ThresholdValues | null>(null);
  const [hasOverride, setHasOverride] = useState(false);

  const endpoint = isHostMode
    ? `/api/v1/hosts/${encodeURIComponent(hostID!)}/alert-thresholds`
    : "/api/v1/settings/alert-thresholds";

  const applyResponse = useCallback((body: ThresholdApiResponse) => {
    const rec = isHostMode ? body.override : body.saved;
    const base = isHostMode ? (body.global ?? body.defaults) : body.defaults;
    setFallback(base);
    setEffective(body.effective);
    setCpu(rec?.cpu_percent !== null && rec?.cpu_percent !== undefined ? String(rec.cpu_percent) : "");
    setMemory(
      rec?.memory_percent !== null && rec?.memory_percent !== undefined
        ? String(rec.memory_percent)
        : "",
    );
    setDisk(rec?.disk_percent !== null && rec?.disk_percent !== undefined ? String(rec.disk_percent) : "");
    setLoad1m(rec?.load_1m !== null && rec?.load_1m !== undefined ? String(rec.load_1m) : "");
    setHasOverride(
      Boolean(
        rec &&
          (rec.cpu_percent !== null ||
            rec.memory_percent !== null ||
            rec.disk_percent !== null ||
            rec.load_1m !== null),
      ),
    );
  }, [isHostMode]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as ThresholdApiResponse & {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error || body.message || `HTTP ${response.status}`);
      }
      applyResponse(body);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : ar
            ? "تعذر تحميل حدود التنبيهات"
            : "Could not load alert thresholds",
      );
    } finally {
      setLoading(false);
    }
  }, [endpoint, applyResponse, ar]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  function parseOptional(raw: string): number | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return Number(trimmed);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = {
        cpu_percent: parseOptional(cpu),
        memory_percent: parseOptional(memory),
        disk_percent: parseOptional(disk),
        load_1m: parseOptional(load1m),
      };
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as ThresholdApiResponse & {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error || body.message || `HTTP ${response.status}`);
      }
      applyResponse(body);
      toast.success(
        isHostMode
          ? ar
            ? "تم حفظ حدود الجهاز"
            : "Device thresholds saved"
          : ar
            ? "تم حفظ الحدود الافتراضية"
            : "Global thresholds saved",
      );
    } catch (reason) {
      toast.error(ar ? "فشل الحفظ" : "Save failed", {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function resetOverride() {
    if (!isHostMode) return;
    setResetting(true);
    try {
      const response = await fetch(endpoint, { method: "DELETE" });
      const body = (await response.json().catch(() => ({}))) as ThresholdApiResponse & {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error || body.message || `HTTP ${response.status}`);
      }
      applyResponse(body);
      toast.success(ar ? "تمت استعادة الحدود العامة" : "Reverted to global defaults");
    } catch (reason) {
      toast.error(ar ? "تعذر إعادة الضبط" : "Reset failed", {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setResetting(false);
    }
  }

  return (
    <Card dir={ar ? "rtl" : "ltr"} className="rounded-2xl border-border bg-card shadow-none">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <BellRing className="size-4 text-muted-foreground" />
            <CardTitle className="text-base">
              {isHostMode
                ? ar
                  ? "تخصيص حدود تنبيهات هذا الجهاز"
                  : "Per-device alert thresholds"
                : ar
                  ? "حدود تنبيهات الموارد الافتراضية"
                  : "Default resource alert thresholds"}
            </CardTitle>
            {isHostMode && (
              <Badge variant={hasOverride ? "secondary" : "outline"} className="text-[11px]">
                {hasOverride
                  ? ar
                    ? "مخصص"
                    : "Override active"
                  : ar
                    ? "يرث الافتراضي"
                    : "Inheriting global"}
              </Badge>
            )}
          </div>
          <CardDescription>
            {isHostMode
              ? ar
                ? "اترك الحقل فارغاً لوراثة القيمة الافتراضية من الإعدادات. تُطبّق هذه الحدود على التنبيهات وWebhooks."
                : "Leave any field blank to inherit the global default. Applies to alerts and webhook dispatches."
              : ar
                ? "تُطبّق هذه الحدود على جميع الأجهزة ما لم يُحدَّد تخصيص خاص لكل جهاز."
                : "Applied across all devices unless a device specifies its own override."}
          </CardDescription>
        </div>

        {isHostMode && hasOverride && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={resetting || saving}
            onClick={() => void resetOverride()}
            className="gap-1.5"
          >
            {resetting ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : (
              <RotateCcw className="size-3.5" />
            )}
            {ar ? "استعادة العام" : "Revert to global"}
          </Button>
        )}
      </CardHeader>

      <CardContent>
        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <span>{error}</span>
            <Button size="sm" variant="outline" onClick={() => void load()}>
              {ar ? "إعادة المحاولة" : "Retry"}
            </Button>
          </div>
        ) : (
          <form onSubmit={(e) => void save(e)} className="space-y-4">
            <FieldGroup className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field>
                <FieldLabel htmlFor={`${hostID ?? "global"}-cpu`}>
                  {ar ? "المعالج CPU (%)" : "CPU (%)"}
                </FieldLabel>
                <Input
                  id={`${hostID ?? "global"}-cpu`}
                  type="number"
                  step="0.5"
                  min={1}
                  max={100}
                  dir="ltr"
                  placeholder={String(fallback.cpu_percent)}
                  value={cpu}
                  onChange={(e) => setCpu(e.target.value)}
                />
                <FieldDescription>
                  {ar
                    ? `الفعال: ${effective?.cpu_percent ?? fallback.cpu_percent}%`
                    : `Effective: ${effective?.cpu_percent ?? fallback.cpu_percent}%`}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${hostID ?? "global"}-mem`}>
                  {ar ? "الذاكرة Memory (%)" : "Memory (%)"}
                </FieldLabel>
                <Input
                  id={`${hostID ?? "global"}-mem`}
                  type="number"
                  step="0.5"
                  min={1}
                  max={100}
                  dir="ltr"
                  placeholder={String(fallback.memory_percent)}
                  value={memory}
                  onChange={(e) => setMemory(e.target.value)}
                />
                <FieldDescription>
                  {ar
                    ? `الفعال: ${effective?.memory_percent ?? fallback.memory_percent}%`
                    : `Effective: ${effective?.memory_percent ?? fallback.memory_percent}%`}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${hostID ?? "global"}-disk`}>
                  {ar ? "القرص Disk (%)" : "Disk (%)"}
                </FieldLabel>
                <Input
                  id={`${hostID ?? "global"}-disk`}
                  type="number"
                  step="0.5"
                  min={1}
                  max={100}
                  dir="ltr"
                  placeholder={String(fallback.disk_percent)}
                  value={disk}
                  onChange={(e) => setDisk(e.target.value)}
                />
                <FieldDescription>
                  {ar
                    ? `الفعال: ${effective?.disk_percent ?? fallback.disk_percent}%`
                    : `Effective: ${effective?.disk_percent ?? fallback.disk_percent}%`}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${hostID ?? "global"}-load`}>
                  {ar ? "الحمل (Load 1m)" : "1m Load"}
                </FieldLabel>
                <Input
                  id={`${hostID ?? "global"}-load`}
                  type="number"
                  step="0.1"
                  min={0.1}
                  max={1000}
                  dir="ltr"
                  placeholder={String(fallback.load_1m)}
                  value={load1m}
                  onChange={(e) => setLoad1m(e.target.value)}
                />
                <FieldDescription>
                  {ar
                    ? `الفعال: ${effective?.load_1m ?? fallback.load_1m}`
                    : `Effective: ${effective?.load_1m ?? fallback.load_1m}`}
                </FieldDescription>
              </Field>
            </FieldGroup>

            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={saving || resetting} className="gap-1.5">
                {saving ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Save className="size-3.5" />
                )}
                {ar ? "حفظ الحدود" : "Save thresholds"}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
