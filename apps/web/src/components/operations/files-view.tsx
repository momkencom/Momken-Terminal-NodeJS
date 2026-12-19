"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import { FileBrowser } from "@/components/file-browser";
import { useLocale } from "@/lib/preferences";

function FilesViewInner() {
  const { hosts, preferredDeviceHost } = useWorkspace();
  const { locale } = useLocale();
  const searchParams = useSearchParams();
  const requestedHost = searchParams.get("host")?.trim() ?? "";
  const requestedPath = searchParams.get("path")?.trim() ?? ".";

  const initialHostID =
    (requestedHost && hosts.some((h) => h.id === requestedHost)
      ? requestedHost
      : preferredDeviceHost && hosts.some((h) => h.id === preferredDeviceHost)
        ? preferredDeviceHost
        : hosts[0]?.id) ?? "";

  return (
    <div className="space-y-4">
      <FileBrowser
        hosts={hosts}
        locale={locale}
        initialHostID={initialHostID}
        initialPath={requestedPath || "."}
        standalone={true}
      />
    </div>
  );
}

export function FilesView() {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted/40" />}>
      <FilesViewInner />
    </Suspense>
  );
}
