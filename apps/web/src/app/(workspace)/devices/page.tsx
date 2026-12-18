"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Plus } from "lucide-react";
import { DeviceOverview } from "@/components/device-overview";
import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/preferences";
import {
  filterWorkspaceItems,
  workspaceRouteBySection,
} from "@/lib/workspace-navigation";

export default function DevicesPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const ar = locale === "ar";
  const {
    hosts,
    loadingHosts,
    apiOnline,
    refreshWorkspace,
    renameDevice,
    deleteDevice,
    setPreferredDeviceHost,
    openAddHostDialog,
    openSSHConfigDialog,
  } = useWorkspace();

  const [query, setQuery] = useState("");

  const filteredHosts = useMemo(() => {
    const matches = new Set(
      filterWorkspaceItems(
        hosts.map((host) => ({
          id: host.id,
          label: host.name,
          keywords: [
            host.hostname,
            host.username,
            host.connection_type ?? "ssh",
          ],
        })),
        query,
      ).map((item) => item.id),
    );
    return hosts.filter((host) => matches.has(host.id));
  }, [hosts, query]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="whitespace-nowrap"
          onClick={openSSHConfigDialog}
        >
          <FileUp className="size-3.5" data-icon="inline-start" />
          {ar ? "استيراد SSH Config" : "Import SSH config"}
        </Button>
        <Button
          type="button"
          size="sm"
          className="whitespace-nowrap"
          onClick={openAddHostDialog}
        >
          <Plus className="size-3.5" data-icon="inline-start" />
          {ar ? "إضافة خادم SSH" : "Add SSH host"}
        </Button>
      </div>

      <DeviceOverview
        devices={hosts}
        filteredDevices={filteredHosts}
        loading={loadingHosts}
        online={apiOnline}
        query={query}
        locale={locale}
        onQueryChange={setQuery}
        onAddAgent={() => router.push(workspaceRouteBySection.connect)}
        onRenameDevice={renameDevice}
        onDeleteDevice={deleteDevice}
        onRefresh={refreshWorkspace}
        onOpenOverview={(id) => {
          setPreferredDeviceHost(id);
          router.push(workspaceRouteBySection.device);
        }}
      />
    </div>
  );
}
