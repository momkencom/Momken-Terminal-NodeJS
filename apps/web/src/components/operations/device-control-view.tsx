"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Pencil,
  Power,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { AlertThresholdsSettings } from "@/components/alert-thresholds-settings";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import {
  OperationDeviceBar,
  OperationNoHostState,
} from "@/components/operations/operation-device-bar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspace } from "@/components/workspace-context";
import { getDeviceConnectionLabel, getDeviceConnectionStatus } from "@/lib/device-connections";
import { resolveOperationHostID } from "@/lib/operation-host";
import { useLocale } from "@/lib/preferences";
import { workspaceRouteBySection } from "@/lib/workspace-navigation";

type PrivilegedPolicy = {
  enabled: boolean;
  read_only_enabled: boolean;
  allowed_operations: string[];
  policy_version: number;
  approval_required: boolean;
  device_key_id?: string;
  signing_key_id?: string;
};

type PrivilegedAuditRow = {
  id: number;
  action: string;
  metadata?: Record<string, unknown>;
  created_at: string;
};

const ALL_PRIVILEGED_OPS = ["systemd.unit.restart", "agent.config.update"] as const;

export function DeviceControlView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const {
    hosts,
    preferredDeviceHost,
    renameDevice,
    deleteDevice,
    refreshWorkspace,
  } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);

  const [renameDraft, setRenameDraft] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);

  const [policy, setPolicy] = useState<PrivilegedPolicy | null>(null);
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [policyError, setPolicyError] = useState("");
  const [auditRows, setAuditRows] = useState<PrivilegedAuditRow[]>([]);

  const [confirmReboot, setConfirmReboot] = useState(false);
  const [rebooting, setRebooting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadControlState = useCallback(async () => {
    if (!hostID) return;
    setPolicyLoading(true);
    setPolicyError("");
    try {
      const [policyRes, auditRes] = await Promise.all([
        fetch(`/api/v1/hosts/${encodeURIComponent(hostID)}/privileged-policy`, {
          cache: "no-store",
        }),
        fetch(`/api/v1/hosts/${encodeURIComponent(hostID)}/privileged-audit`, {
          cache: "no-store",
        }),
      ]);
      const policyBody = (await policyRes.json().catch(() => ({}))) as PrivilegedPolicy & {
        error?: string;
      };
      if (!policyRes.ok) {
        throw new Error(policyBody.error || "Could not load privileged policy");
      }
      setPolicy(policyBody);
      if (auditRes.ok) {
        const rows = (await auditRes.json().catch(() => [])) as PrivilegedAuditRow[];
        setAuditRows(Array.isArray(rows) ? rows : []);
      }
    } catch (reason) {
      setPolicyError(reason instanceof Error ? reason.message : "Could not load policy");
      setPolicy(null);
    } finally {
      setPolicyLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(loadControlState);
  }, [loadControlState]);

  const effectiveRenameValue = renameDraft ?? selectedHost?.name ?? "";

  async function saveRename() {
    if (!selectedHost || !effectiveRenameValue.trim()) return;
    setRenaming(true);
    try {
      await renameDevice(selectedHost.id, effectiveRenameValue.trim());
      setRenameDraft(null);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Rename failed");
    } finally {
      setRenaming(false);
    }
  }

  async function savePolicy(nextPolicy: PrivilegedPolicy) {
    if (!hostID) return;
    setPolicySaving(true);
    try {
      const payload = nextPolicy.enabled
        ? {
            enabled: true,
            read_only_enabled: nextPolicy.read_only_enabled,
            allowed_operations: nextPolicy.allowed_operations,
          }
        : {
            enabled: false,
            read_only_enabled: false,
            allowed_operations: [],
          };
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/privileged-policy`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = (await response.json().catch(() => ({}))) as PrivilegedPolicy & {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "Could not update policy");
      setPolicy(body);
      toast.success(ar ? "تم تحديث سياسة التحكم المميّز" : "Privileged policy updated");
      await loadControlState();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Policy update failed");
    } finally {
      setPolicySaving(false);
    }
  }

  async function executeReboot() {
    if (!hostID) return;
    setRebooting(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/control/power`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reboot" }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Reboot command failed");
      toast.success(
        ar
          ? "تم إرسال أمر إعادة التشغيل بنجاح"
          : "Reboot command dispatched to device",
      );
      setConfirmReboot(false);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Reboot failed");
    } finally {
      setRebooting(false);
    }
  }

  async function executeDelete() {
    if (!selectedHost) return;
    setDeleting(true);
    try {
      await deleteDevice(selectedHost.id);
      setConfirmDelete(false);
      setSelectedHostID("");
      refreshWorkspace();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="control"
        title={ar ? "التحكم وإدارة الجهاز" : "Device control & management"}
        description={
          ar
            ? "إدارة هوية الجهاز وقناة Connector Agent وحدود التنبيهات والسياسات المميّزة وإجراءات الطاقة"
            : "Manage host identity, Connector Agent status, alert thresholds, privileged policy and power controls"
        }
        hosts={hosts}
        hostID={hostID}
        selectedHost={selectedHost}
        locale={locale}
        loading={policyLoading}
        onSelectHost={(next) => {
          setRenameDraft(null);
          setSelectedHostID(next);
        }}
        onRefresh={() => void loadControlState()}
      />

      {!hostID || !selectedHost ? (
        <OperationNoHostState locale={locale} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Pencil className="size-4 text-muted-foreground" />
                  {ar ? "هوية الجهاز وتفاصيل الاتصال" : "Device identity & connection"}
                </CardTitle>
                <CardDescription>
                  {ar
                    ? "تعديل اسم العرض أو ربط Agent إضافي أو إزالة الجهاز من مساحة العمل"
                    : "Update the display label, link an outbound Agent or remove this host"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-3 text-xs sm:grid-cols-2">
                  <div>
                    <p className="text-muted-foreground">{ar ? "العنوان" : "Endpoint"}</p>
                    <p className="font-mono font-medium tabular-nums">
                      {selectedHost.connection_type === "agent"
                        ? "Outbound Agent"
                        : `${selectedHost.hostname}:${selectedHost.port}`}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">{ar ? "المستخدم والمصادقة" : "User & auth"}</p>
                    <p className="font-mono font-medium">
                      {selectedHost.username} · {selectedHost.auth_type}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">{ar ? "قناة الاتصال" : "Channel"}</p>
                    <p className="font-medium">{getDeviceConnectionLabel(selectedHost)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">{ar ? "الحالة" : "Status"}</p>
                    <p className="font-medium">{getDeviceConnectionStatus(selectedHost, locale)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">{ar ? "إصدار Agent" : "Agent version"}</p>
                    <p className="font-mono font-medium">
                      {selectedHost.agent_version ? `v${selectedHost.agent_version}` : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">{ar ? "آخر اتصال" : "Last seen"}</p>
                    <p className="font-medium tabular-nums">
                      {selectedHost.agent_last_seen_at
                        ? new Date(selectedHost.agent_last_seen_at).toLocaleString(ar ? "ar-EG" : "en-US")
                        : "—"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <label htmlFor="control-device-name" className="text-xs font-medium">
                      {ar ? "اسم العرض" : "Display name"}
                    </label>
                    <Input
                      id="control-device-name"
                      value={effectiveRenameValue}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      maxLength={80}
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="h-9"
                    disabled={
                      renaming ||
                      !effectiveRenameValue.trim() ||
                      effectiveRenameValue.trim() === selectedHost.name
                    }
                    onClick={() => void saveRename()}
                  >
                    {renaming ? (ar ? "جارٍ الحفظ…" : "Saving…") : ar ? "حفظ الاسم" : "Save name"}
                  </Button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <Button
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    render={<Link href={workspaceRouteBySection.connect} />}
                  >
                    {ar ? "ربط / إدارة Agent" : "Enroll / manage Agent"}
                  </Button>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmReboot(true)}
                      disabled={rebooting}
                    >
                      <Power className="size-3.5" />
                      {ar ? "إعادة تشغيل الجهاز" : "Reboot device"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => setConfirmDelete(true)}
                      disabled={deleting}
                    >
                      <Trash2 className="size-3.5" />
                      {ar ? "حذف الجهاز" : "Delete device"}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="size-4 text-muted-foreground" />
                  {ar ? "سياسة التنفيذ المميّزة (Privileged Policy)" : "Privileged channel policy"}
                </CardTitle>
                <CardDescription>
                  {ar
                    ? "تحكم بالعمليات الموقّعة التي يتطلب تنفيذها موافقة المالك الصريحة"
                    : "Control signed operations requiring explicit owner approval before execution"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {policyLoading && !policy ? (
                  <Skeleton className="h-40 w-full rounded-lg" />
                ) : policyError ? (
                  <p role="alert" className="text-sm text-destructive">
                    {policyError}
                  </p>
                ) : policy ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        {ar ? "إصدار السياسة" : "Policy version"}: v{policy.policy_version}
                      </span>
                      <span>
                        {policy.device_key_id
                          ? `${ar ? "معرّف المفتاح" : "Key ID"}: ${policy.device_key_id}`
                          : ar
                            ? "غير مفعّل بعد"
                            : "Not initialized"}
                      </span>
                    </div>

                    <div className="space-y-2.5 text-sm">
                      <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
                        <span>
                          <span className="block font-medium">
                            {ar ? "تفعيل القناة المميّزة" : "Enable privileged channel"}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {ar
                              ? "يسمح بإصدار طلبات موقّعة لهذا الجهاز فقط"
                              : "Allows signed execution envelopes scoped to this host"}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={policy.enabled}
                          disabled={policySaving}
                          onChange={(event) =>
                            void savePolicy({
                              ...policy,
                              enabled: event.target.checked,
                            })
                          }
                        />
                      </label>

                      <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
                        <span>
                          <span className="block font-medium">
                            {ar ? "تمكين القياسات للقراءة فقط" : "Allow read-only telemetry"}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {ar
                              ? "السماح بقراءة الحالة دون تنفيذ تعديلات"
                              : "Permits status inspection without state mutations"}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={policy.read_only_enabled}
                          disabled={!policy.enabled || policySaving}
                          onChange={(event) =>
                            void savePolicy({
                              ...policy,
                              read_only_enabled: event.target.checked,
                            })
                          }
                        />
                      </label>

                      <div className="space-y-1.5 rounded-lg border border-border p-3">
                        <p className="text-xs font-medium text-muted-foreground">
                          {ar ? "العمليات المسموح بها بموافقة مسبقة" : "Approval-gated operations"}
                        </p>
                        <div className="grid gap-2 pt-1 sm:grid-cols-2">
                          {ALL_PRIVILEGED_OPS.map((op) => {
                            const checked = policy.allowed_operations.includes(op);
                            return (
                              <label
                                key={op}
                                className="flex items-center gap-2 rounded-md border border-border px-2.5 py-2 font-mono text-xs"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!policy.enabled || policySaving}
                                  onChange={(event) => {
                                    const nextOps = event.target.checked
                                      ? [...policy.allowed_operations, op]
                                      : policy.allowed_operations.filter((item) => item !== op);
                                    void savePolicy({
                                      ...policy,
                                      allowed_operations: nextOps,
                                    });
                                  }}
                                />
                                <span className="truncate">{op}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {auditRows.length > 0 && (
                      <div className="space-y-1.5 border-t border-border pt-3">
                        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                          <Activity className="size-3.5" />
                          {ar ? "آخر أحداث السياسة المميّزة" : "Recent privileged audit events"}
                        </p>
                        <div className="max-h-32 space-y-1 overflow-y-auto text-xs">
                          {auditRows.slice(0, 6).map((ev) => (
                            <div
                              key={ev.id}
                              className="flex items-center justify-between gap-2 border-b border-border/60 py-1 last:border-0"
                            >
                              <span className="font-mono">{ev.action}</span>
                              <span className="text-muted-foreground tabular-nums">
                                {new Date(ev.created_at).toLocaleString(ar ? "ar-EG" : "en-US")}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : null}
              </CardContent>
            </Card>
          </div>

          <AlertThresholdsSettings key={hostID} locale={locale} hostID={hostID} />
        </div>
      )}

      <ConfirmActionDialog
        open={confirmReboot}
        onOpenChange={(open) => {
          if (!open && !rebooting) setConfirmReboot(false);
        }}
        title={ar ? "تأكيد إعادة تشغيل الجهاز" : "Confirm device reboot"}
        description={
          ar
            ? `هل تريد إعادة تشغيل ${selectedHost?.name ?? ""}؟ ستنقطع جميع الجلسات والخدمات مؤقتاً.`
            : `Are you sure you want to reboot ${selectedHost?.name ?? "this device"}? Active sessions and running services will restart.`
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "إعادة تشغيل الآن" : "Reboot device"}
        busy={rebooting}
        onConfirm={() => void executeReboot()}
      />

      <ConfirmActionDialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!open && !deleting) setConfirmDelete(false);
        }}
        title={ar ? "حذف الجهاز؟" : "Delete device?"}
        description={
          ar
            ? `سيتم حذف ${selectedHost?.name ?? ""} وإزالة بيانات الاتصال واعتماد Agent.`
            : `Remove ${selectedHost?.name ?? "this device"} and its stored credentials from this workspace.`
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "حذف الجهاز" : "Delete device"}
        busy={deleting}
        onConfirm={() => void executeDelete()}
      />
    </div>
  );
}
