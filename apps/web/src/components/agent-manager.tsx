"use client";

import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  Clock,
  Cloud,
  Copy,
  Folder,
  KeyRound,
  Laptop,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Tag,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useAppConfig } from "@/components/app-config-provider";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getStandaloneAgentEnrollmentPayload } from "@/lib/device-connections";

type Props = { locale: "ar" | "en" };

type Enrollment = {
  id?: string;
  code: string;
  name?: string;
  folder_id?: string | null;
  tags?: string[];
  expires_in: number;
  expires_at?: string;
  server_url: string;
  host_id?: string;
};

type PendingEnrollment = {
  id: string;
  name: string;
  host_id: string | null;
  folder_id: string | null;
  tags: string[];
  created_at: string;
  expires_at: string;
};

type AgentDevice = {
  id: string;
  name: string;
  connection_type: "ssh" | "agent" | "hybrid";
  agent_online: boolean;
  agent_last_seen_at?: string;
  agent_version?: string;
  folder_id?: string | null;
  tags?: string[];
  hostname?: string;
  port?: number;
  auth_type?: string;
};

const NO_FOLDER = "__none__";

function parseTagInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ).slice(0, 12);
}

function formatExpiryRemaining(expiresAt: string, ar: boolean): string {
  const diffMs = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return ar ? "منتهي" : "Expired";
  }
  const totalSec = Math.ceil(diffMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 1) {
    return ar ? `${mins}د ${secs}ث` : `${mins}m ${secs}s`;
  }
  return ar ? `${secs}ث` : `${secs}s`;
}

export function AgentManager({ locale }: Props) {
  const appConfig = useAppConfig();
  const ar = locale === "ar";
  const { hostFolders, refreshWorkspace } = useWorkspace();

  const [deviceName, setDeviceName] = useState("");
  const [selectedFolder, setSelectedFolder] = useState(NO_FOLDER);
  const [tagsInput, setTagsInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);

  const [pending, setPending] = useState<PendingEnrollment[]>([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [revokingPendingId, setRevokingPendingId] = useState("");
  const [revokePendingTarget, setRevokePendingTarget] = useState<PendingEnrollment | null>(null);

  const [devices, setDevices] = useState<AgentDevice[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(true);
  const [revoking, setRevoking] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<AgentDevice | null>(null);

  const [rotateTarget, setRotateTarget] = useState<AgentDevice | null>(null);
  const [rotatingId, setRotatingId] = useState("");
  const [rotationResult, setRotationResult] = useState<Enrollment | null>(null);

  const folderNameById = useMemo(
    () => new Map(hostFolders.map((folder) => [folder.id, folder.name])),
    [hostFolders],
  );

  const refreshAll = useCallback(async () => {
    try {
      const [hostsRes, pendingRes] = await Promise.all([
        fetch("/api/v1/hosts", { cache: "no-store" }),
        fetch("/api/v1/agents/enrollments", { cache: "no-store" }),
      ]);
      if (!hostsRes.ok) throw new Error(ar ? "تعذر تحميل الأجهزة" : "Could not load devices");
      const items = (await hostsRes.json()) as AgentDevice[];
      setDevices(
        items.filter(
          (item) =>
            item.connection_type === "agent" || item.connection_type === "hybrid",
        ),
      );
      if (pendingRes.ok) {
        const pendingItems = (await pendingRes.json()) as PendingEnrollment[];
        setPending(Array.isArray(pendingItems) ? pendingItems : []);
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : ar
            ? "تعذر تحميل الأجهزة"
            : "Could not load devices",
      );
    } finally {
      setLoadingDevices(false);
      setLoadingPending(false);
    }
  }, [ar]);

  useEffect(() => {
    void Promise.resolve().then(() => refreshAll());
  }, [refreshAll]);

  function buildInstallCommand(item: Enrollment | null): string {
    if (!item) return "";
    const serverURL = item.server_url.replace(/\/+$/, "");
    return `curl -fsSL ${serverURL}/install.sh | sudo bash -s -- --server "${serverURL}" --token "${item.code}"`;
  }

  const command = buildInstallCommand(enrollment);
  const rotationCommand = buildInstallCommand(rotationResult);

  async function createEnrollment(event: FormEvent) {
    event.preventDefault();
    const basePayload = getStandaloneAgentEnrollmentPayload(deviceName);
    if (!basePayload) {
      toast.error(
        ar
          ? "أدخل اسماً صالحاً للجهاز (1–80 حرفاً)"
          : "Enter a valid device name (1–80 characters)",
      );
      return;
    }

    const folder_id = selectedFolder !== NO_FOLDER ? selectedFolder : null;
    const tags = parseTagInput(tagsInput);

    setBusy(true);
    try {
      const response = await fetch("/api/v1/agents/enrollments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...basePayload,
          ...(folder_id ? { folder_id } : {}),
          tags,
        }),
      });
      const body = (await response.json()) as Enrollment & { error?: string; message?: string };
      if (!response.ok) {
        throw new Error(body.error ?? body.message ?? "Could not create enrollment");
      }
      setEnrollment(body);
      setDeviceName("");
      setSelectedFolder(NO_FOLDER);
      setTagsInput("");
      toast.success(ar ? "تم إنشاء أمر ربط الجهاز" : "Enrollment command created");
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Enrollment failed");
    } finally {
      setBusy(false);
    }
  }

  async function confirmRevokePending() {
    if (!revokePendingTarget) return;
    const id = revokePendingTarget.id;
    setRevokingPendingId(id);
    try {
      const response = await fetch(`/api/v1/agents/enrollments/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error(ar ? "تعذر إلغاء رمز الربط" : "Could not revoke enrollment code");
      }
      setPending((items) => items.filter((item) => item.id !== id));
      if (enrollment?.id === id) {
        setEnrollment(null);
      }
      setRevokePendingTarget(null);
      toast.success(ar ? "تم إلغاء رمز الربط" : "Enrollment code revoked");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : ar
            ? "تعذر إلغاء رمز الربط"
            : "Could not revoke enrollment code",
      );
    } finally {
      setRevokingPendingId("");
    }
  }

  async function confirmRotateToken() {
    if (!rotateTarget) return;
    const id = rotateTarget.id;
    setRotatingId(id);
    try {
      const response = await fetch(`/api/v1/agents/${encodeURIComponent(id)}/rotate-token`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as Enrollment & {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error ?? body.message ?? "Could not rotate token");
      }
      setRotateTarget(null);
      setRotationResult(body);
      toast.success(
        ar
          ? "تم إلغاء المفتاح القديم وإنشاء رمز إعادة ربط"
          : "Previous token invalidated and re-enrollment code created",
      );
      await refreshAll();
      refreshWorkspace();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : ar
            ? "تعذر تدوير المفتاح"
            : "Could not rotate token",
      );
    } finally {
      setRotatingId("");
    }
  }

  async function confirmRevokeDevice() {
    if (!revokeTarget) return;
    const id = revokeTarget.id;
    setRevoking(id);
    try {
      const response = await fetch(`/api/v1/agents/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error(ar ? "تعذر إلغاء ربط الجهاز" : "Could not revoke device");
      setDevices((items) => items.filter((item) => item.id !== id));
      setRevokeTarget(null);
      toast.success(ar ? "تم إلغاء ربط الجهاز" : "Device revoked");
      refreshWorkspace();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : ar
            ? "تعذر إلغاء ربط الجهاز"
            : "Could not revoke device",
      );
    } finally {
      setRevoking("");
    }
  }

  async function copyText(text: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(ar ? "تم نسخ أمر التثبيت" : "Install command copied");
    } catch {
      toast.error(ar ? "تعذر نسخ الأمر" : "Could not copy command");
    }
  }

  return (
    <div className="space-y-6">
      <Card className="rounded-2xl border-border bg-card">
        <CardHeader className="pb-1">
          <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
            <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-muted text-foreground">
              <Cloud className="size-4" />
            </span>
            {ar ? "ربط جهاز جديد" : "Enroll a new device"}
          </CardTitle>
          <CardDescription>
            {ar
              ? "اتصال صادر مشفر عبر HTTPS دون فتح منافذ واردة. أدخل اسماً للجهاز ثم أنشئ أمر تثبيت أحادي الاستخدام."
              : "Outbound encrypted HTTPS connection with no inbound ports. Name your device to generate a one-time install command."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void createEnrollment(event)} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="agent-device-name">
                  {ar ? "اسم الجهاز" : "Device name"}
                </FieldLabel>
                <Input
                  id="agent-device-name"
                  value={deviceName}
                  onChange={(event) => setDeviceName(event.target.value)}
                  maxLength={80}
                  required
                  placeholder="production-api-01"
                  dir="ltr"
                  className="font-mono text-sm"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="agent-device-folder">
                  {ar ? "المجلد (اختياري)" : "Folder (optional)"}
                </FieldLabel>
                <Select
                  value={selectedFolder}
                  onValueChange={(value) => setSelectedFolder(value ?? NO_FOLDER)}
                >
                  <SelectTrigger id="agent-device-folder" className="h-10 w-full rounded-xl dark:bg-[#2f2f2f]">
                    <SelectValue placeholder={ar ? "بدون مجلد" : "No folder"}>
                      {selectedFolder === NO_FOLDER
                        ? ar
                          ? "بدون مجلد"
                          : "No folder"
                        : hostFolders.find((folder) => folder.id === selectedFolder)?.name ??
                          (ar ? "بدون مجلد" : "No folder")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_FOLDER}>
                      {ar ? "بدون مجلد" : "No folder"}
                    </SelectItem>
                    {hostFolders.map((folder) => (
                      <SelectItem key={folder.id} value={folder.id}>
                        {folder.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="agent-device-tags">
                {ar ? "الوسوم (اختياري، مفصولة بفاصلة)" : "Tags (optional, comma-separated)"}
              </FieldLabel>
              <Input
                id="agent-device-tags"
                value={tagsInput}
                onChange={(event) => setTagsInput(event.target.value)}
                placeholder={ar ? "prod, api, eu-west" : "prod, api, eu-west"}
                dir="ltr"
                className="font-mono text-sm"
              />
              <FieldDescription>
                {ar
                  ? "رمز الربط صالح لعشر دقائق ويُستخدم مرة واحدة فقط لإضافة الجهاز وتطبيق المجلد والوسوم تلقائياً."
                  : "The enrollment token expires in 10 minutes and applies the assigned folder and tags upon registration."}
              </FieldDescription>
            </Field>

            <div className="flex justify-end">
              <Button type="submit" disabled={busy || !deviceName.trim()}>
                <Plus className="size-4" data-icon="inline-start" />
                {busy
                  ? ar
                    ? "جارٍ الإنشاء…"
                    : "Generating…"
                  : ar
                    ? "إنشاء أمر تثبيت Agent"
                    : "Generate Agent install command"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {enrollment && (
        <Card className="rounded-2xl border-border bg-card">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base font-semibold">
                {ar ? "أكمل الربط على الجهاز" : "Finish setup on your device"}
                {enrollment.name ? ` · ${enrollment.name}` : ""}
              </CardTitle>
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                {ar ? "صالح لـ 10 دقائق" : "Expires in 10 min"}
              </span>
            </div>
            <CardDescription>
              {ar
                ? "شغّل الأمر التالي في طرفية Linux على الجهاز الذي تريد إضافته. الرمز أحادي الاستخدام."
                : "Run this command in Linux on the device you want to add. The token can only be used once."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5">
            <pre
              dir="ltr"
              className="overflow-x-auto whitespace-pre-wrap break-all rounded-xl border border-border bg-muted/60 p-4 font-mono text-xs leading-6 text-foreground"
            >
              {command}
            </pre>
            <Button className="w-full" onClick={() => void copyText(command)}>
              <Copy data-icon="inline-start" />
              {ar ? "نسخ أمر التثبيت والربط" : "Copy install & enroll command"}
            </Button>
            <div className="flex items-start gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#10a37f]" />
              {ar
                ? "لا تشارك الأمر؛ يحتوي رمز ربط مؤقتاً. بعد التسجيل يحصل الجهاز على مفتاح مستقل يُحفظ محلياً بصلاحيات مقيدة."
                : "Do not share this command; it contains a temporary enrollment code. After registration the device receives its own credential stored locally with restricted permissions."}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="rounded-2xl border-border bg-card">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <Clock className="size-4 text-muted-foreground" />
                  {ar ? "رموز الربط المعلّقة" : "Pending enrollment codes"}
                </CardTitle>
                <CardDescription>
                  {ar
                    ? "لا تُعرض قيمة الرمز الخام بعد الإنشاء."
                    : "Raw codes are never shown again after creation."}
                </CardDescription>
              </div>
              <span className="text-sm font-medium text-muted-foreground tabular-nums">
                {pending.length}
              </span>
            </div>
          </CardHeader>
          <CardContent>
            {loadingPending ? (
              <p className="text-sm text-muted-foreground">{ar ? "جارٍ التحميل…" : "Loading…"}</p>
            ) : pending.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">
                {ar ? "لا توجد رموز ربط معلّقة حالياً." : "No pending enrollment codes."}
              </p>
            ) : (
              <div className="divide-y divide-border">
                {pending.map((item) => {
                  const folderName = item.folder_id ? folderNameById.get(item.folder_id) : undefined;
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                          {item.host_id && (
                            <>
                              <span className="font-medium text-foreground/80">
                                {ar ? "تدوير مفتاح" : "Token rotation"}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          {folderName && (
                            <>
                              <span className="inline-flex items-center gap-1">
                                <Folder className="size-3" />
                                {folderName}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          {item.tags.length > 0 && (
                            <>
                              <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                                <Tag className="size-2.5" />
                                {item.tags.join(", ")}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span>
                            {ar ? "ينتهي خلال " : "Expires in "}
                            {formatExpiryRemaining(item.expires_at, ar)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{new Date(item.created_at).toLocaleTimeString(ar ? "ar-EG" : "en-US")}</span>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={revokingPendingId === item.id}
                        onClick={() => setRevokePendingTarget(item)}
                      >
                        <Trash2 className="size-3.5" data-icon="inline-start" />
                        {ar ? "إلغاء الرمز" : "Revoke"}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-border bg-card">
          <CardHeader>
            <CardTitle className="text-base font-semibold">
              {ar ? "تنزيل Agent مباشرة" : "Direct Agent downloads"}
            </CardTitle>
            <CardDescription>
              {ar
                ? "روابط مباشرة لتنزيل نسخة Linux المناسبة لمعمارية جهازك."
                : "Direct download URLs for the matching Linux architecture."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5">
            <a
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-4 text-sm font-medium transition-colors hover:bg-muted"
              href="/downloads/momken-terminal-agent-linux-amd64"
              download={`${appConfig.agentBinaryName}-linux-amd64`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Link2 className="size-4 text-muted-foreground" />
                Linux x86_64
              </span>
              <span className="font-mono text-xs text-muted-foreground">amd64</span>
            </a>
            <a
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-4 text-sm font-medium transition-colors hover:bg-muted"
              href="/downloads/momken-terminal-agent-linux-arm64"
              download={`${appConfig.agentBinaryName}-linux-arm64`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Link2 className="size-4 text-muted-foreground" />
                Linux ARM64
              </span>
              <span className="font-mono text-xs text-muted-foreground">arm64</span>
            </a>
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-2xl border-border bg-card">
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-semibold">
                {ar ? "الأجهزة المرتبطة" : "Enrolled devices"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "حالة اتصال وكلاء الأجهزة وإصدارها وآخر ظهور وتدوير المفاتيح."
                  : "Connector Agent health, version, last heartbeat, and credential rotation."}
              </CardDescription>
            </div>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => void refreshAll()}
              aria-label={ar ? "تحديث الأجهزة" : "Refresh devices"}
            >
              <RefreshCw className="size-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loadingDevices ? (
            <p className="text-sm text-muted-foreground">{ar ? "جارٍ التحميل…" : "Loading…"}</p>
          ) : devices.length === 0 ? (
            <Empty className="rounded-xl border border-dashed border-border py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Laptop />
                </EmptyMedia>
                <EmptyTitle>{ar ? "لا توجد أجهزة مرتبطة" : "No enrolled devices"}</EmptyTitle>
                <EmptyDescription>
                  {ar
                    ? "أدخل اسم جهاز بالأعلى لإنشاء أمر ربط مؤقت."
                    : "Enter a device name above to generate a one-time enrollment command."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="divide-y divide-border">
              {devices.map((device) => {
                const folderName = device.folder_id
                  ? folderNameById.get(device.folder_id)
                  : undefined;
                return (
                  <div
                    key={device.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`size-2 shrink-0 rounded-full ${
                            device.agent_online ? "bg-[#10a37f]" : "bg-muted-foreground/40"
                          }`}
                          aria-hidden="true"
                        />
                        <p className="truncate text-sm font-medium text-foreground">
                          {device.name}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                        <span
                          className={
                            device.agent_online ? "font-medium text-[#10a37f]" : "text-muted-foreground"
                          }
                        >
                          {device.agent_online
                            ? ar
                              ? "متصل"
                              : "Online"
                            : ar
                              ? "غير متصل"
                              : "Offline"}
                        </span>
                        {device.agent_version && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[11px]">v{device.agent_version}</span>
                          </>
                        )}
                        {folderName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <Folder className="size-3" />
                              {folderName}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>
                          {device.agent_last_seen_at
                            ? `${ar ? "آخر اتصال: " : "Last seen: "}${new Date(
                                device.agent_last_seen_at,
                              ).toLocaleString(ar ? "ar-EG" : "en-US")}`
                            : ar
                              ? "لم يُسجل اتصال بعد"
                              : "No heartbeat recorded"}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={rotatingId === device.id}
                        onClick={() => setRotateTarget(device)}
                      >
                        <KeyRound className="size-3.5" data-icon="inline-start" />
                        {ar ? "تدوير المفتاح" : "Rotate token"}
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={revoking === device.id}
                        onClick={() => setRevokeTarget(device)}
                        aria-label={ar ? "إلغاء ربط الجهاز" : "Revoke device"}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex items-start gap-3 border-t border-border/70 pt-5 text-sm text-muted-foreground">
        <Link2 className="mt-0.5 size-4 shrink-0" />
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">
            {ar ? "طريقة الاتصال" : "Connection model"}
          </p>
          <p className="text-xs leading-5">
            {ar
              ? "الجهاز يتصل بالخادم عبر HTTPS الصادر ويستقبل المهام المصرح بها فقط. لا يتم فتح أي منافذ واردة على جهازك."
              : "The device connects outbound over HTTPS and receives only authorized tasks. No inbound ports are opened on your device."}
          </p>
        </div>
      </div>

      <ConfirmActionDialog
        open={revokePendingTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevokePendingTarget(null);
        }}
        title={ar ? "إلغاء رمز الربط المعلّق؟" : "Revoke pending enrollment code?"}
        description={
          ar
            ? `سيتم حذف رمز الربط الخاص بـ ${revokePendingTarget?.name ?? ""} ولن يعمل بعد الآن.`
            : `The enrollment code for ${revokePendingTarget?.name ?? "this device"} will be invalidated immediately.`
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "إلغاء الرمز" : "Revoke code"}
        onConfirm={() => void confirmRevokePending()}
        busy={Boolean(revokingPendingId)}
      />

      <ConfirmActionDialog
        open={rotateTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRotateTarget(null);
        }}
        title={ar ? "تدوير مفتاح Connector Agent؟" : "Rotate Connector Agent token?"}
        description={
          ar
            ? `سيتم إبطال المفتاح الحالي لجهاز ${rotateTarget?.name ?? ""} فوراً وإنشاء أمر إعادة ربط صالح لعشر دقائق.`
            : `The current credential for ${rotateTarget?.name ?? "this device"} will stop working immediately and a 10-minute re-enrollment command will be issued.`
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "تدوير الآن" : "Rotate token"}
        onConfirm={() => void confirmRotateToken()}
        busy={Boolean(rotatingId)}
      />

      <ConfirmActionDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
        title={ar ? "إلغاء اعتماد الجهاز؟" : "Revoke device access?"}
        description={
          ar
            ? "سيتم فصل قناة Connector Agent وإلغاء رمز الوصول الخاص بهذا الجهاز."
            : "This disconnects the Connector Agent channel and revokes the device access credential."
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "إلغاء الاعتماد" : "Revoke device"}
        onConfirm={() => void confirmRevokeDevice()}
        busy={Boolean(revoking)}
      />

      <Dialog
        open={rotationResult !== null}
        onOpenChange={(open) => {
          if (!open) setRotationResult(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {ar ? "أمر إعادة ربط الجهاز" : "Re-enroll device command"}
              {rotationResult?.name ? ` · ${rotationResult.name}` : ""}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? "تم إبطال المفتاح السابق فوراً. شغّل هذا الأمر على الجهاز خلال 10 دقائق لتفعيل مفتاح جديد."
                : "The previous credential has been invalidated. Run this command on the host within 10 minutes to issue a new token."}
            </DialogDescription>
          </DialogHeader>
          <pre
            dir="ltr"
            className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 font-mono text-xs leading-6"
          >
            {rotationCommand}
          </pre>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRotationResult(null)}>
              {ar ? "إغلاق" : "Close"}
            </Button>
            <Button onClick={() => void copyText(rotationCommand)}>
              <Copy className="size-4" data-icon="inline-start" />
              {ar ? "نسخ الأمر" : "Copy command"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
