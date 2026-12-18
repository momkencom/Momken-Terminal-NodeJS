import type { Host } from "@/components/workspace-context";

export function resolveOperationHostID(
  hosts: readonly Pick<Host, "id">[],
  selectedHostID: string,
  preferredDeviceHost: string,
): string {
  if (selectedHostID && hosts.some((host) => host.id === selectedHostID)) {
    return selectedHostID;
  }
  if (preferredDeviceHost && hosts.some((host) => host.id === preferredDeviceHost)) {
    return preferredDeviceHost;
  }
  return hosts[0]?.id ?? "";
}

export function formatBytesCompact(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}
