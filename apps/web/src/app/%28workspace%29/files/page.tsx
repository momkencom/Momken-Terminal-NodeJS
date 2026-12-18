"use client";

import { useWorkspace } from "@/components/workspace-context";
import { FileBrowser } from "@/components/file-browser";
import { useLocale } from "@/lib/preferences";

export default function FilesPage() {
  const { hosts, preferredDeviceHost } = useWorkspace();
  const { locale } = useLocale();

  const initialHostID =
    (preferredDeviceHost && hosts.some((h) => h.id === preferredDeviceHost)
      ? preferredDeviceHost
      : hosts[0]?.id) ?? "";

  return (
    <div className="space-y-4">
      <FileBrowser
        hosts={hosts}
        locale={locale}
        initialHostID={initialHostID}
        standalone={true}
      />
    </div>
  );
}
