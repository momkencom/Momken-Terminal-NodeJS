"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { TerminalWorkspace } from "@/components/terminal-workspace";
import { useWorkspace } from "@/components/workspace-context";
import { useLocale } from "@/lib/preferences";
import { workspaceRouteBySection } from "@/lib/workspace-navigation";

function TerminalViewInner() {
  const router = useRouter();
  const { hosts, preferredDeviceHost } = useWorkspace();
  const { locale } = useLocale();
  const searchParams = useSearchParams();
  const requestedHost = searchParams.get("host")?.trim() ?? "";

  const initialHostID =
    (requestedHost && hosts.some((h) => h.id === requestedHost)
      ? requestedHost
      : preferredDeviceHost && hosts.some((h) => h.id === preferredDeviceHost)
        ? preferredDeviceHost
        : hosts[0]?.id) ?? "";

  return (
    <TerminalWorkspace
      hosts={hosts}
      locale={locale}
      initialHostID={initialHostID}
      onAddHost={() => router.push(workspaceRouteBySection.connect)}
      defaultFullscreen={false}
    />
  );
}

export function TerminalView() {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted/40" />}>
      <TerminalViewInner />
    </Suspense>
  );
}
