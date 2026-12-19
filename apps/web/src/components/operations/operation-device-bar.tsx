"use client";

import Link from "next/link";
import { AlertCircle, ArrowLeft, ArrowRight, RefreshCw, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type Host, useWorkspace } from "@/components/workspace-context";
import { getDeviceConnectionLabel, getDeviceConnectionStatus } from "@/lib/device-connections";
import { workspaceRouteBySection } from "@/lib/workspace-navigation";

export type OperationPageSection =
  | "device"
  | "control"
  | "docker"
  | "processes"
  | "systemctl"
  | "nginx"
  | "coolify"
  | "databases"
  | "jobs";

const operationTabs: { id: OperationPageSection; en: string; ar: string }[] = [
  { id: "device", en: "Overview", ar: "نظرة عامة" },
  { id: "control", en: "Control", ar: "التحكم" },
  { id: "docker", en: "Docker", ar: "Docker" },
  { id: "processes", en: "Processes", ar: "العمليات" },
  { id: "systemctl", en: "Systemctl", ar: "Systemctl" },
  { id: "nginx", en: "Nginx", ar: "Nginx" },
  { id: "coolify", en: "Coolify", ar: "Coolify" },
  { id: "databases", en: "Databases", ar: "قواعد البيانات" },
  { id: "jobs", en: "Jobs & Alerts", ar: "المهام" },
];

export function OperationDeviceBar({
  section,
  title,
  description,
  hosts,
  hostID,
  selectedHost,
  locale,
  loading,
  onSelectHost,
  onRefresh,
  actions,
}: {
  section: OperationPageSection;
  title: string;
  description: string;
  hosts: Host[];
  hostID: string;
  selectedHost?: Host;
  locale: "ar" | "en";
  loading?: boolean;
  onSelectHost: (id: string) => void;
  onRefresh?: () => void;
  actions?: React.ReactNode;
}) {
  const ar = locale === "ar";
  const { setPreferredDeviceHost } = useWorkspace();

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Button
            size="icon"
            variant="outline"
            className="mt-0.5 size-9 shrink-0"
            nativeButton={false}
            render={<Link href={workspaceRouteBySection.hosts} />}
            aria-label={ar ? "العودة إلى الأجهزة" : "Back to devices"}
          >
            {ar ? <ArrowRight className="size-4" /> : <ArrowLeft className="size-4" />}
          </Button>
          <div className="min-w-0 space-y-1">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
            <p className="text-sm text-muted-foreground">{description}</p>
            {selectedHost && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{selectedHost.name}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {selectedHost.connection_type === "agent"
                    ? "Outbound Agent"
                    : `${selectedHost.hostname}:${selectedHost.port}`}
                </span>
                <span aria-hidden="true">·</span>
                <span>{getDeviceConnectionLabel(selectedHost)}</span>
                <span aria-hidden="true">·</span>
                <span>{getDeviceConnectionStatus(selectedHost, locale)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:justify-end">
          <Select
            value={hostID}
            onValueChange={(value) => {
              const next = value ?? "";
              setPreferredDeviceHost(next);
              onSelectHost(next);
            }}
          >
            <SelectTrigger
              className="min-h-10 min-w-0 flex-1 sm:min-h-9 sm:w-64 sm:flex-none"
              aria-label={ar ? "الجهاز المحدد" : "Selected device"}
            >
              <SelectValue placeholder={ar ? "اختر الجهاز" : "Select device"} />
            </SelectTrigger>
            <SelectContent>
              {hosts.map((host) => (
                <SelectItem key={host.id} value={host.id}>
                  {host.name} · {getDeviceConnectionLabel(host)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {onRefresh && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-10 shrink-0 whitespace-nowrap sm:min-h-9"
              onClick={onRefresh}
              disabled={!hostID || Boolean(loading)}
              aria-label={ar ? "تحديث" : "Refresh"}
            >
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{ar ? "تحديث" : "Refresh"}</span>
            </Button>
          )}
          {actions}
        </div>
      </div>

      <nav
        aria-label={ar ? "أقسام عمليات الجهاز" : "Device operations sections"}
        className="flex items-center gap-1 overflow-x-auto rounded-lg border border-border bg-muted/30 p-1"
      >
        {operationTabs.map((tab) => {
          const active = tab.id === section;
          return (
            <Link
              key={tab.id}
              href={workspaceRouteBySection[tab.id]}
              onClick={() => {
                if (hostID) setPreferredDeviceHost(hostID);
              }}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors sm:min-h-8 ${
                active
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {ar ? tab.ar : tab.en}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function OperationNoHostState({ locale }: { locale: "ar" | "en" }) {
  const ar = locale === "ar";
  return (
    <Card className="shadow-none">
      <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
        <Server className="size-8 text-muted-foreground" />
        <div className="space-y-1">
          <p className="text-sm font-medium">
            {ar ? "لا يوجد جهاز محدد" : "No device available"}
          </p>
          <p className="text-xs text-muted-foreground">
            {ar
              ? "أضف خادم SSH أو اربط جهازاً عبر Agent أولاً لعرض هذه الصفحة."
              : "Add an SSH server or enroll an Agent device first to inspect it here."}
          </p>
        </div>
        <Button size="sm" nativeButton={false} render={<Link href={workspaceRouteBySection.hosts} />}>
          {ar ? "إدارة الأجهزة" : "Manage devices"}
        </Button>
      </CardContent>
    </Card>
  );
}

export function OperationErrorState({
  locale,
  error,
  onRetry,
  offlineAgent,
}: {
  locale: "ar" | "en";
  error?: string;
  onRetry?: () => void;
  offlineAgent?: boolean;
}) {
  const ar = locale === "ar";
  return (
    <Card className="shadow-none">
      <CardContent className="flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          {offlineAgent ? (
            <Server className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
          ) : (
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" />
          )}
          <div className="space-y-1">
            <p className={`text-sm font-medium ${offlineAgent ? "text-foreground" : "text-destructive"}`} role="alert">
              {offlineAgent
                ? ar
                  ? "الجهاز غير متصل عبر Agent"
                  : "Agent device is offline"
                : error || (ar ? "تعذر الاتصال بالجهاز" : "Could not reach device")}
            </p>
            <p className="text-xs text-muted-foreground">
              {offlineAgent
                ? ar
                  ? "شغّل خدمة Agent على الجهاز المستهدف لتنفيذ الفحص والتحكم عن بُعد."
                  : "Start the outbound Agent service on this device to run live inspection and controls."
                : ar
                  ? "تأكد من إمكانية الوصول عبر SSH أو Agent وصلاحيات القراءة المطلوبة."
                  : "Verify SSH or Agent connectivity and service inspection permissions on this host."}
            </p>
          </div>
        </div>
        {onRetry && (
          <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={onRetry}>
            <RefreshCw className="size-3.5" />
            {ar ? "إعادة المحاولة" : "Retry"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
