"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  BellRing,
  Radio,
  RefreshCw,
  ShieldAlert,
  TerminalSquare,
  Trash2,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useLocale } from "@/lib/preferences";
import { workspaceRouteBySection } from "@/lib/workspace-navigation";

export type LiveFeedEvent = {
  id: string;
  kind: "job" | "alert" | "audit";
  title: string;
  detail: string;
  severity: "ok" | "warning" | "error" | "info";
  timestamp: string;
  href: string;
};

export type LiveStreamStatus = "connected" | "connecting" | "reconnecting" | "paused" | "offline";

type FilterKind = "all" | "job" | "alert" | "audit";

type LiveEventsDrawerProps = {
  events: LiveFeedEvent[];
  unreadCount: number;
  status: LiveStreamStatus;
  onOpenChange: (open: boolean) => void;
  onClear: () => void;
  onReconnect: () => void;
};

const copy = {
  en: {
    triggerLabel: "Live events",
    connected: "Live",
    connecting: "Connecting",
    reconnecting: "Reconnecting",
    paused: "Paused",
    offline: "Offline",
    title: "Live events",
    description:
      "Real-time job updates, resource alerts, and audit activity from the workspace event stream.",
    clear: "Clear",
    reconnect: "Reconnect",
    emptyTitle: "No live events yet",
    emptyDesc:
      "Job runs, alert transitions, and audit actions will appear here as they stream in.",
    all: "All",
    job: "Jobs",
    alert: "Alerts",
    audit: "Audit",
    openSection: "Open view",
    jobsLink: "Jobs",
    alertsLink: "Alerts",
    auditLink: "Audit",
  },
  ar: {
    triggerLabel: "الأحداث المباشرة",
    connected: "مباشر",
    connecting: "جارٍ الاتصال",
    reconnecting: "إعادة اتصال",
    paused: "متوقف مؤقتاً",
    offline: "غير متصل",
    title: "الأحداث المباشرة",
    description:
      "تحديثات المهام والتنبيهات وسجل التدقيق في الوقت الفعلي من قناة الأحداث.",
    clear: "مسح",
    reconnect: "إعادة الاتصال",
    emptyTitle: "لا توجد أحداث مباشرة بعد",
    emptyDesc:
      "ستظهر تحديثات المهام والتنبيهات وإجراءات التدقيق هنا فور وصولها.",
    all: "الكل",
    job: "المهام",
    alert: "التنبيهات",
    audit: "التدقيق",
    openSection: "فتح القسم",
    jobsLink: "المهام",
    alertsLink: "التنبيهات",
    auditLink: "التدقيق",
  },
} as const;

export function LiveEventsDrawer({
  events,
  unreadCount,
  status,
  onOpenChange,
  onClear,
  onReconnect,
}: LiveEventsDrawerProps) {
  const { locale, isRTL } = useLocale();
  const t = copy[locale];
  const [filter, setFilter] = useState<FilterKind>("all");

  const filteredEvents = useMemo(
    () => (filter === "all" ? events : events.filter((event) => event.kind === filter)),
    [events, filter],
  );

  const isHealthy = status === "connected";
  const statusLabel = t[status];
  const StatusIcon = isHealthy ? Radio : status === "offline" || status === "paused" ? WifiOff : RefreshCw;

  return (
    <Sheet onOpenChange={onOpenChange}>
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={
              unreadCount > 0
                ? `${t.triggerLabel} (${unreadCount})`
                : `${t.triggerLabel}: ${statusLabel}`
            }
            className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium sm:min-h-9 sm:px-3"
          />
        }
      >
        <StatusIcon
          className={`size-3.5 shrink-0 ${
            isHealthy
              ? "text-[#10a37f]"
              : status === "reconnecting" || status === "connecting"
                ? "animate-spin text-amber-600 dark:text-amber-400"
                : "text-muted-foreground"
          }`}
        />
        <span className="hidden lg:inline">{statusLabel}</span>
        {unreadCount > 0 && (
          <span className="font-mono text-[11px] font-semibold tabular-nums text-foreground">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </SheetTrigger>

      <SheetContent
        side={isRTL ? "left" : "right"}
        dir={isRTL ? "rtl" : "ltr"}
        className="flex w-[min(100vw,26rem)] max-w-[100vw] flex-col gap-0 p-0 sm:max-w-md"
      >
        <SheetHeader className="border-b border-border px-5 py-4 pe-12">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                isHealthy
                  ? "text-[#10a37f]"
                  : status === "offline" || status === "paused"
                    ? "text-destructive"
                    : "text-amber-700 dark:text-amber-400"
              }`}
            >
              <StatusIcon className="size-3.5" />
              {statusLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{events.length}</span>
          </div>
          <SheetTitle className="text-base font-semibold">{t.title}</SheetTitle>
          <SheetDescription className="text-xs leading-5">
            {t.description}
          </SheetDescription>
        </SheetHeader>

        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1">
            {(["all", "job", "alert", "audit"] as const).map((kind) => {
              const active = filter === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setFilter(kind)}
                  className={`min-h-9 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors sm:min-h-7 ${
                    active
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t[kind]}
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isHealthy && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-9 px-2 text-xs sm:min-h-7"
                onClick={onReconnect}
              >
                <RefreshCw className="size-3.5" />
                <span className="sr-only sm:not-sr-only">{t.reconnect}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-9 px-2 text-xs text-muted-foreground hover:text-foreground sm:min-h-7"
              onClick={onClear}
              disabled={events.length === 0}
            >
              <Trash2 className="size-3.5" />
              <span className="sr-only sm:not-sr-only">{t.clear}</span>
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {filteredEvents.length === 0 ? (
            <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 px-4 text-center">
              <Radio className="size-6 text-muted-foreground/70" />
              <p className="text-sm font-medium text-foreground">{t.emptyTitle}</p>
              <p className="max-w-xs text-xs leading-5 text-muted-foreground">
                {t.emptyDesc}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border/80">
              {filteredEvents.map((event) => {
                const KindIcon =
                  event.kind === "job"
                    ? TerminalSquare
                    : event.kind === "alert"
                      ? BellRing
                      : ShieldAlert;
                const toneClass =
                  event.severity === "error"
                    ? "text-destructive"
                    : event.severity === "warning"
                      ? "text-amber-700 dark:text-amber-400"
                      : event.severity === "ok"
                        ? "text-[#10a37f]"
                        : "text-muted-foreground";

                return (
                  <li key={event.id} className="py-3 first:pt-1">
                    <Link
                      href={event.href}
                      className="group block rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/50"
                    >
                      <div className="flex items-start gap-2.5">
                        <KindIcon className={`mt-0.5 size-4 shrink-0 ${toneClass}`} />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium text-foreground">
                              {event.title}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground" dir="ltr">
                              {new Date(event.timestamp).toLocaleTimeString(
                                locale === "ar" ? "ar-EG" : "en-US",
                                { hour: "2-digit", minute: "2-digit", second: "2-digit" },
                              )}
                            </span>
                          </div>
                          <p className="truncate text-xs text-muted-foreground" dir="ltr">
                            {event.detail}
                          </p>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3 text-xs">
          <Link
            href={workspaceRouteBySection.jobs}
            className="text-muted-foreground transition-colors hover:text-foreground"
          >
            {t.jobsLink}
          </Link>
          <span aria-hidden="true" className="text-border">·</span>
          <Link
            href={workspaceRouteBySection.alerts}
            className="text-muted-foreground transition-colors hover:text-foreground"
          >
            {t.alertsLink}
          </Link>
          <span aria-hidden="true" className="text-border">·</span>
          <Link
            href={workspaceRouteBySection.audit}
            className="text-muted-foreground transition-colors hover:text-foreground"
          >
            {t.auditLink}
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  );
}
