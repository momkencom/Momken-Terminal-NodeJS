"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

type MonitoringConfig = {
  scheduler_enabled: boolean;
  offline_check_interval_sec: number;
  offline_threshold_sec: number;
  updated_at: string | null;
};

const INTERVAL_OPTIONS = [
  { value: "0", en: "Disabled", ar: "معطّل" },
  { value: "15", en: "Every 15 seconds", ar: "كل 15 ثانية" },
  { value: "30", en: "Every 30 seconds", ar: "كل 30 ثانية" },
  { value: "60", en: "Every 60 seconds", ar: "كل 60 ثانية" },
  { value: "120", en: "Every 2 minutes", ar: "كل دقيقتين" },
  { value: "300", en: "Every 5 minutes", ar: "كل 5 دقائق" },
] as const;

export function MonitoringSchedulerSettings({ locale }: { locale: "ar" | "en" }) {
  const ar = locale === "ar";
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [intervalSec, setIntervalSec] = useState("30");
  const [thresholdSec, setThresholdSec] = useState("90");

  const loadSettings = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/settings/monitoring", { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as MonitoringConfig;
      setEnabled(Boolean(body.scheduler_enabled));
      setIntervalSec(String(body.offline_check_interval_sec ?? 30));
      setThresholdSec(String(body.offline_threshold_sec ?? 90));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadSettings());
  }, [loadSettings]);

  async function saveSettings() {
    const parsedInterval = Number.parseInt(intervalSec, 10);
    const parsedThreshold = Number.parseInt(thresholdSec, 10);
    if (!Number.isInteger(parsedThreshold) || parsedThreshold < 30 || parsedThreshold > 900) {
      toast.error(
        ar
          ? "يجب أن تكون مهلة انقطاع الاتصال بين 30 و 900 ثانية"
          : "Offline threshold must be between 30 and 900 seconds",
      );
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/v1/settings/monitoring", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduler_enabled: enabled,
          offline_check_interval_sec: parsedInterval,
          offline_threshold_sec: parsedThreshold,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as MonitoringConfig & {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error ?? body.message ?? "Could not save scheduler settings");
      }
      setEnabled(Boolean(body.scheduler_enabled));
      setIntervalSec(String(body.offline_check_interval_sec));
      setThresholdSec(String(body.offline_threshold_sec));
      toast.success(
        ar ? "تم حفظ إعدادات فحص انقطاع الاتصال" : "Offline check settings saved",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="rounded-2xl border-border bg-card shadow-none">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Clock className="size-4 text-muted-foreground" />
          {ar ? "مجدول فحص انقطاع اتصال Agent" : "Background offline Agent checks"}
        </CardTitle>
        <CardDescription>
          {ar
            ? "يتحقق الخادم تلقائياً من نبض Connector Agent ويرسل تنبيهات Webhook عند تجاوز المهلة المحددة."
            : "Automatically inspect Connector Agent heartbeats in the background and dispatch webhook alerts when a host goes offline."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border p-3">
          <div>
            <p className="text-sm font-medium">
              {ar ? "تفعيل الفحص الخلفي التلقائي" : "Enable background scheduler"}
            </p>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "يشمل تنبيهات انقطاع الاتصال وتحديث حالة الاستعادة تلقائياً."
                : "Runs offline Agent detection and auto-resolves alerts on heartbeat recovery."}
            </p>
          </div>
          <Switch
            checked={enabled}
            disabled={loading || saving}
            onCheckedChange={setEnabled}
            aria-label={ar ? "تفعيل الفحص الخلفي" : "Enable background scheduler"}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="monitoring-check-interval">
              {ar ? "فترة الفحص التلقائي" : "Check interval"}
            </FieldLabel>
            <Select
              value={intervalSec}
              onValueChange={(value) => setIntervalSec(value ?? "30")}
              disabled={loading || saving || !enabled}
            >
              <SelectTrigger id="monitoring-check-interval">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTERVAL_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {ar ? opt.ar : opt.en}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor="monitoring-offline-threshold">
              {ar ? "مهلة اعتبار الجهاز غير متصل (ثانية)" : "Offline threshold (seconds)"}
            </FieldLabel>
            <Input
              id="monitoring-offline-threshold"
              type="number"
              min={30}
              max={900}
              step={10}
              value={thresholdSec}
              disabled={loading || saving}
              onChange={(event) => setThresholdSec(event.target.value)}
              dir="ltr"
              className="font-mono tabular-nums"
            />
            <FieldDescription>
              {ar ? "النطاق المسموح: 30 إلى 900 ثانية (الافتراضي: 90)." : "Allowed range: 30 to 900 seconds (default: 90)."}
            </FieldDescription>
          </Field>
        </div>

        <div className="flex justify-end">
          <Button
            type="button"
            disabled={loading || saving}
            onClick={() => void saveSettings()}
          >
            <Save className="size-4" data-icon="inline-start" />
            {saving ? (ar ? "جارٍ الحفظ…" : "Saving…") : (ar ? "حفظ الإعدادات" : "Save settings")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
