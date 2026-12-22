"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  BellRing,
  CheckCircle2,
  Copy,
  History,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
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
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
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

type Locale = "ar" | "en";

type WebhookEndpoint = {
  id: string;
  url: string;
  description: string;
  events: string[];
  enabled: boolean;
  secret_configured: boolean;
  secret_preview: string;
  createdAt: string;
  updatedAt: string;
};

type WebhookDelivery = {
  id: string;
  webhookId: string;
  event: string;
  payload: string;
  statusCode: number | null;
  responseBody: string | null;
  durationMs: number;
  error: string | null;
  deliveredAt: string;
  status: string;
};

const EVENT_OPTIONS = [
  { id: "alert.cpu", en: "CPU threshold", ar: "تجاوز حد المعالج (CPU)" },
  { id: "alert.memory", en: "Memory threshold", ar: "تجاوز حد الذاكرة (Memory)" },
  { id: "alert.disk", en: "Disk threshold", ar: "تجاوز حد القرص (Disk)" },
  { id: "alert.load", en: "System load", ar: "ارتفاع حمل النظام (Load)" },
  { id: "alert.agent_offline", en: "Offline Agent", ar: "انقطاع اتصال Agent" },
] as const;

const copy = {
  en: {
    title: "Webhook alert notifications",
    description:
      "Dispatch HMAC-SHA256 signed JSON alerts to external HTTPS endpoints when thresholds are exceeded or a Connector Agent goes offline.",
    add: "Add webhook",
    refresh: "Refresh",
    emptyTitle: "No webhook endpoints configured",
    emptyDesc:
      "Add an HTTPS endpoint to receive signed alert payloads from device monitoring.",
    url: "Endpoint URL",
    urlHint: "Public HTTP/HTTPS URL only. Private, loopback, and metadata IPs are blocked.",
    desc: "Description",
    descPlaceholder: "e.g. Opsgenie / Slack relay / PagerDuty bridge",
    events: "Subscribed events",
    secret: "Signing secret",
    secretPreview: "Secret",
    secretHint: "Leave blank on create to auto-generate a strong whsec_ secret, or on edit to keep the current encrypted secret.",
    enabled: "Enabled",
    disabled: "Paused",
    status: "Status",
    actions: "Actions",
    test: "Send test",
    testing: "Testing…",
    deliveries: "Deliveries",
    edit: "Edit",
    remove: "Delete",
    save: "Save changes",
    create: "Create webhook",
    cancel: "Cancel",
    saving: "Saving…",
    createTitle: "Add webhook endpoint",
    editTitle: "Edit webhook endpoint",
    formDesc: "Secrets are encrypted at rest and signed via X-Momken-Signature (HMAC-SHA256).",
    secretRevealTitle: "Copy your signing secret now",
    secretRevealDesc:
      "For security, this signing secret is encrypted at rest and will not be shown again.",
    copySecret: "Copy secret",
    copied: "Copied to clipboard",
    done: "Done",
    deliveriesTitle: "Recent deliveries",
    deliveriesDesc: "Latest 30 webhook dispatch attempts for this endpoint.",
    noDeliveries: "No deliveries recorded yet.",
    eventCol: "Event",
    codeCol: "HTTP",
    latencyCol: "Latency",
    timeCol: "Time",
    deleteTitle: "Delete webhook endpoint?",
    deleteDesc: "Future threshold alerts will stop dispatching to this URL and its delivery log will be removed.",
    loadError: "Could not load webhooks",
    saveError: "Could not save webhook",
    deleteError: "Could not delete webhook",
    testOk: "Test webhook delivered",
    testFail: "Test webhook failed",
    created: "Webhook created",
    updated: "Webhook updated",
    deleted: "Webhook deleted",
    securityNote: "All secrets are encrypted with AES-256-GCM; redirects and private IP targets are blocked to prevent SSRF.",
    enableToggle: "Active and receiving alerts",
  },
  ar: {
    title: "تنبيهات Webhook",
    description:
      "أرسل تنبيهات JSON موقّعة بـ HMAC-SHA256 إلى روابط خارجية عند تجاوز الحدود أو انقطاع اتصال Connector Agent.",
    add: "إضافة Webhook",
    refresh: "تحديث",
    emptyTitle: "لا توجد روابط Webhook مضافة",
    emptyDesc:
      "أضف رابط HTTPS لاستقبال تنبيهات المراقبة الموقّعة من أجهزتك.",
    url: "رابط الاستقبال (URL)",
    urlHint: "روابط HTTP/HTTPS عامة فقط. يتم حظر العناوين الخاصة والمحلية وروابط metadata.",
    desc: "الوصف",
    descPlaceholder: "مثال: تنبيهات Ops / وسيط Slack",
    events: "الأحداث المشترك بها",
    secret: "مفتاح التوقيع (Secret)",
    secretPreview: "المفتاح",
    secretHint: "اتركه فارغاً عند الإنشاء لتوليد مفتاح whsec_ عشوائي، أو عند التعديل للإبقاء على المفتاح المشفّر الحالي.",
    enabled: "مفعّل",
    disabled: "متوقف",
    status: "الحالة",
    actions: "إجراءات",
    test: "إرسال اختبار",
    testing: "جارٍ الإرسال…",
    deliveries: "السجل",
    edit: "تعديل",
    remove: "حذف",
    save: "حفظ التغييرات",
    create: "إنشاء Webhook",
    cancel: "إلغاء",
    saving: "جارٍ الحفظ…",
    createTitle: "إضافة رابط Webhook",
    editTitle: "تعديل رابط Webhook",
    formDesc: "يتم تشفير المفاتيح قبل التخزين وتوقيع الطلبات عبر X-Momken-Signature.",
    secretRevealTitle: "انسخ مفتاح التوقيع الآن",
    secretRevealDesc:
      "لأسباب أمنية، يتم تشفير هذا المفتاح ولن يُعرض بالكامل مرة أخرى.",
    copySecret: "نسخ المفتاح",
    copied: "تم النسخ إلى الحافظة",
    done: "تم",
    deliveriesTitle: "آخر عمليات الإرسال",
    deliveriesDesc: "آخر 30 محاولة إرسال لهذا الرابط.",
    noDeliveries: "لا توجد عمليات إرسال مسجلة بعد.",
    eventCol: "الحدث",
    codeCol: "HTTP",
    latencyCol: "الزمن",
    timeCol: "الوقت",
    deleteTitle: "هل تريد حذف رابط Webhook؟",
    deleteDesc: "سيتوقف إرسال التنبيهات المستقبلية لهذا الرابط وسيُحذف سجل الإرسال المرتبط به.",
    loadError: "تعذر تحميل روابط Webhook",
    saveError: "تعذر حفظ رابط Webhook",
    deleteError: "تعذر حذف رابط Webhook",
    testOk: "تم إرسال اختبار Webhook بنجاح",
    testFail: "فشل اختبار Webhook",
    created: "تم إنشاء Webhook",
    updated: "تم تحديث Webhook",
    deleted: "تم حذف Webhook",
    securityNote: "تُشفّر جميع المفاتيح بـ AES-256-GCM وتُحظر إعادة التوجيه والعناوين الخاصة للحماية من SSRF.",
    enableToggle: "مفعّل ويستقبل التنبيهات",
  },
} satisfies Record<Locale, Record<string, string>>;

export function WebhookSettings({ locale }: { locale: Locale }) {
  const t = copy[locale];
  const ar = locale === "ar";
  const [items, setItems] = useState<WebhookEndpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [testingId, setTestingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WebhookEndpoint | null>(null);
  const [formUrl, setFormUrl] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formSecret, setFormSecret] = useState("");
  const [formEvents, setFormEvents] = useState<string[]>(["alert.cpu", "alert.memory", "alert.disk"]);
  const [formEnabled, setFormEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<WebhookEndpoint | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [deliveriesTarget, setDeliveriesTarget] = useState<WebhookEndpoint | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/v1/webhooks", { cache: "no-store" });
      const body = (await response.json().catch(() => [])) as WebhookEndpoint[] | { error?: string };
      if (!response.ok) {
        throw new Error((body as { error?: string }).error || t.loadError);
      }
      setItems(Array.isArray(body) ? body : []);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : t.loadError;
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [t.loadError]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function openCreate() {
    setEditing(null);
    setFormUrl("");
    setFormDesc("");
    setFormSecret("");
    setFormEvents(["alert.cpu", "alert.memory", "alert.disk"]);
    setFormEnabled(true);
    setFormOpen(true);
  }

  function openEdit(item: WebhookEndpoint) {
    setEditing(item);
    setFormUrl(item.url);
    setFormDesc(item.description);
    setFormSecret("");
    setFormEvents(item.events.length ? item.events : ["alert.cpu", "alert.memory", "alert.disk"]);
    setFormEnabled(item.enabled);
    setFormOpen(true);
  }

  function toggleEvent(eventId: string, checked: boolean) {
    setFormEvents((current) =>
      checked ? Array.from(new Set([...current, eventId])) : current.filter((e) => e !== eventId),
    );
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        url: formUrl.trim(),
        description: formDesc.trim(),
        events: formEvents.length ? formEvents : ["alert.cpu", "alert.memory", "alert.disk"],
        enabled: formEnabled,
      };
      if (formSecret.trim()) {
        payload.secret = formSecret.trim();
      }
      const response = await fetch(
        editing ? `/api/v1/webhooks/${encodeURIComponent(editing.id)}` : "/api/v1/webhooks",
        {
          method: editing ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = (await response.json().catch(() => ({}))) as WebhookEndpoint & {
        secret?: string;
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error || body.message || t.saveError);
      }
      setFormOpen(false);
      if (!editing && body.secret) {
        setRevealedSecret(body.secret);
        toast.success(t.created);
      } else {
        toast.success(editing ? t.updated : t.created);
      }
      await load();
    } catch (reason) {
      toast.error(t.saveError, {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(item: WebhookEndpoint) {
    setTogglingId(item.id);
    try {
      const response = await fetch(`/api/v1/webhooks/${encodeURIComponent(item.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || t.saveError);
      setItems((current) =>
        current.map((entry) => (entry.id === item.id ? { ...entry, enabled: !item.enabled } : entry)),
      );
      toast.success(t.updated);
    } catch (reason) {
      toast.error(t.saveError, {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setTogglingId(null);
    }
  }

  async function sendTest(item: WebhookEndpoint) {
    setTestingId(item.id);
    try {
      const response = await fetch(`/api/v1/webhooks/${encodeURIComponent(item.id)}/test`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as {
        status?: string;
        status_code?: number | null;
        duration_ms?: number;
        error?: string | null;
      };
      if (!response.ok) throw new Error(body.error || t.testFail);
      if (body.status === "success") {
        toast.success(t.testOk, {
          description: `HTTP ${body.status_code ?? "—"} · ${body.duration_ms ?? 0} ms`,
        });
      } else {
        toast.error(t.testFail, {
          description: body.error || `HTTP ${body.status_code ?? "—"} · ${body.duration_ms ?? 0} ms`,
        });
      }
    } catch (reason) {
      toast.error(t.testFail, {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setTestingId(null);
    }
  }

  async function openDeliveries(item: WebhookEndpoint) {
    setDeliveriesTarget(item);
    setDeliveries([]);
    setDeliveriesLoading(true);
    try {
      const response = await fetch(
        `/api/v1/webhooks/${encodeURIComponent(item.id)}/deliveries`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => [])) as WebhookDelivery[] | { error?: string };
      if (!response.ok) throw new Error((body as { error?: string }).error || t.loadError);
      setDeliveries(Array.isArray(body) ? body : []);
    } catch (reason) {
      toast.error(t.loadError, {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setDeliveriesLoading(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/v1/webhooks/${encodeURIComponent(deleteTarget.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || t.deleteError);
      }
      setItems((current) => current.filter((item) => item.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success(t.deleted);
    } catch (reason) {
      toast.error(t.deleteError, {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setDeleting(false);
    }
  }

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t.copied);
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  }

  return (
    <Card className="rounded-2xl border-border bg-card shadow-none" dir={ar ? "rtl" : "ltr"}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <BellRing className="size-4 text-muted-foreground" />
            <CardTitle>{t.title}</CardTitle>
          </div>
          <CardDescription className="max-w-2xl leading-6">{t.description}</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
            className="gap-2"
          >
            {loading ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {t.refresh}
          </Button>
          <Button size="sm" onClick={openCreate} className="gap-2">
            <Plus className="size-4" />
            {t.add}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : error ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            {error}
          </div>
        ) : items.length === 0 ? (
          <Empty className="min-h-40 border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BellRing className="size-5" />
              </EmptyMedia>
              <EmptyTitle>{t.emptyTitle}</EmptyTitle>
              <EmptyDescription>{t.emptyDesc}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <div className="space-y-2.5 md:hidden">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="space-y-3 rounded-xl border border-border bg-card p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-medium text-foreground" dir="ltr" title={item.url}>
                        {item.url}
                      </p>
                      {item.description && (
                        <p className="truncate text-xs text-muted-foreground">{item.description}</p>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={item.enabled ? "secondary" : "outline"}
                      disabled={togglingId === item.id}
                      aria-pressed={item.enabled}
                      onClick={() => void toggleEnabled(item)}
                      className="h-9 shrink-0 gap-1.5 text-xs"
                    >
                      <span
                        className={`size-1.5 rounded-full ${
                          item.enabled ? "bg-[#10a37f]" : "bg-muted-foreground"
                        }`}
                      />
                      {item.enabled ? t.enabled : t.disabled}
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span className="font-mono" dir="ltr">
                      {item.events.map((ev) => ev.replace(/^alert\./, "")).join(" · ")}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {item.secret_preview}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-10 gap-1 px-2 text-xs"
                      aria-label={t.test}
                      disabled={testingId === item.id}
                      onClick={() => void sendTest(item)}
                    >
                      {testingId === item.id ? (
                        <LoaderCircle className="size-3.5 animate-spin" />
                      ) : (
                        <Send className="size-3.5" />
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-10 gap-1 px-2 text-xs"
                      aria-label={t.deliveries}
                      onClick={() => void openDeliveries(item)}
                    >
                      <History className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-10 gap-1 px-2 text-xs"
                      aria-label={t.edit}
                      onClick={() => openEdit(item)}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-10 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                      aria-label={t.remove}
                      onClick={() => setDeleteTarget(item)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.url}</TableHead>
                    <TableHead>{t.events}</TableHead>
                    <TableHead>{t.secretPreview}</TableHead>
                    <TableHead>{t.status}</TableHead>
                    <TableHead className="text-end">{t.actions}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="max-w-xs">
                        <p className="truncate font-mono text-xs" dir="ltr" title={item.url}>
                          {item.url}
                        </p>
                        {item.description && (
                          <p className="truncate text-xs text-muted-foreground">{item.description}</p>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground" dir="ltr">
                        {item.events.map((ev) => ev.replace(/^alert\./, "")).join(" · ")}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground tabular-nums" dir="ltr">
                        {item.secret_preview}
                      </TableCell>
                      <TableCell>
                        <Button
                          type="button"
                          size="sm"
                          variant={item.enabled ? "secondary" : "outline"}
                          disabled={togglingId === item.id}
                          aria-pressed={item.enabled}
                          onClick={() => void toggleEnabled(item)}
                          className="h-7 gap-1.5 text-xs"
                        >
                          <span
                            className={`size-1.5 rounded-full ${
                              item.enabled ? "bg-[#10a37f]" : "bg-muted-foreground"
                            }`}
                          />
                          {item.enabled ? t.enabled : t.disabled}
                        </Button>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.test}
                            title={t.test}
                            disabled={testingId === item.id}
                            onClick={() => void sendTest(item)}
                          >
                            {testingId === item.id ? (
                              <LoaderCircle className="size-3.5 animate-spin" />
                            ) : (
                              <Send className="size-3.5" />
                            )}
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.deliveries}
                            title={t.deliveries}
                            onClick={() => void openDeliveries(item)}
                          >
                            <History className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.edit}
                            title={t.edit}
                            onClick={() => openEdit(item)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            aria-label={t.remove}
                            title={t.remove}
                            onClick={() => setDeleteTarget(item)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}

        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0 text-[#10a37f]" />
          {t.securityNote}
        </p>
      </CardContent>

      {/* Create / Edit Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto" dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle>{editing ? t.editTitle : t.createTitle}</DialogTitle>
            <DialogDescription>{t.formDesc}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void submitForm(e)} className="space-y-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="webhook-url">{t.url}</FieldLabel>
                <Input
                  id="webhook-url"
                  type="url"
                  dir="ltr"
                  required
                  placeholder="https://hooks.example.com/momken"
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                />
                <FieldDescription>{t.urlHint}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="webhook-desc">{t.desc}</FieldLabel>
                <Input
                  id="webhook-desc"
                  placeholder={t.descPlaceholder}
                  maxLength={255}
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="webhook-secret">{t.secret}</FieldLabel>
                <Input
                  id="webhook-secret"
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  placeholder={editing ? editing.secret_preview : "whsec_..."}
                  value={formSecret}
                  onChange={(e) => setFormSecret(e.target.value)}
                />
                <FieldDescription>{t.secretHint}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel>{t.events}</FieldLabel>
                <div className="grid gap-2 sm:grid-cols-2">
                  {EVENT_OPTIONS.map((ev) => {
                    const checked = formEvents.includes(ev.id);
                    return (
                      <label
                        key={ev.id}
                        className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs hover:bg-muted/40"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(state) => toggleEvent(ev.id, Boolean(state))}
                        />
                        <span>{ar ? ev.ar : ev.en}</span>
                      </label>
                    );
                  })}
                </div>
              </Field>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  checked={formEnabled}
                  onCheckedChange={(state) => setFormEnabled(Boolean(state))}
                />
                <span>{t.enableToggle}</span>
              </label>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                {t.cancel}
              </Button>
              <Button type="submit" disabled={saving || !formUrl.trim()}>
                {saving ? t.saving : editing ? t.save : t.create}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* One-time secret reveal dialog */}
      <Dialog open={revealedSecret !== null} onOpenChange={(open) => !open && setRevealedSecret(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto" dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle>{t.secretRevealTitle}</DialogTitle>
            <DialogDescription>{t.secretRevealDesc}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 rounded-lg border bg-muted p-3">
            <code className="min-w-0 flex-1 break-all font-mono text-xs" dir="ltr">
              {revealedSecret}
            </code>
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={t.copySecret}
              onClick={() => revealedSecret && void copyText(revealedSecret)}
            >
              <Copy className="size-4" />
            </Button>
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => setRevealedSecret(null)}>
              {t.done}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delivery log dialog */}
      <Dialog
        open={deliveriesTarget !== null}
        onOpenChange={(open) => !open && setDeliveriesTarget(null)}
      >
        <DialogContent className="max-h-[85vh] w-[min(96vw,780px)] sm:max-w-3xl" dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle>{t.deliveriesTitle}</DialogTitle>
            <DialogDescription className="truncate font-mono text-xs" dir="ltr">
              {deliveriesTarget?.url}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] overflow-auto rounded-lg border">
            {deliveriesLoading ? (
              <div className="space-y-2 p-4">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : deliveries.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">{t.noDeliveries}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.eventCol}</TableHead>
                    <TableHead>{t.codeCol}</TableHead>
                    <TableHead>{t.latencyCol}</TableHead>
                    <TableHead>{t.timeCol}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          {d.status === "success" ? (
                            <CheckCircle2 className="size-3.5 text-[#10a37f]" />
                          ) : (
                            <XCircle className="size-3.5 text-destructive" />
                          )}
                          <span className="font-mono text-xs">{d.event}</span>
                        </div>
                        {d.error && (
                          <p className="max-w-xs truncate text-[11px] text-destructive" title={d.error}>
                            {d.error}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {d.statusCode ?? "—"}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {d.durationMs} ms
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {new Date(d.deliveredAt).toLocaleString(ar ? "ar-YE" : "en-US")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeliveriesTarget(null)}>
              {t.done}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && !deleting && setDeleteTarget(null)}
        title={t.deleteTitle}
        description={`${deleteTarget?.url ?? ""} — ${t.deleteDesc}`}
        cancelLabel={t.cancel}
        confirmLabel={t.remove}
        busy={deleting}
        onConfirm={() => void confirmDelete()}
      />
    </Card>
  );
}
