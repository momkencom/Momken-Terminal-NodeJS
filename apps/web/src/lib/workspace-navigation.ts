export type WorkspaceItem<T extends string = string> = {
  id: T;
  label: string;
  keywords?: readonly string[];
};

export function getWorkspaceItem<T extends string>(
  items: readonly WorkspaceItem<T>[],
  id: string,
): WorkspaceItem<T> | undefined {
  return items.find((item) => item.id === id);
}

export function filterWorkspaceItems<T extends string>(
  items: readonly WorkspaceItem<T>[],
  query: string,
): WorkspaceItem<T>[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [...items];
  return items.filter((item) =>
    [item.label, ...(item.keywords ?? [])].some((value) =>
      value.toLocaleLowerCase().includes(normalized),
    ),
  );
}

export const primaryWorkspaceSections = [
  "fleet",
  "hosts",
  "connect",
  "alerts",
  "jobs",
  "device",
  "control",
  "agents",
  "gateway",
  "marketplace",
  "secrets",
  "environment",
  "audit",
  "settings",
  "billing",
  "admin",
] as const;

export type WorkspaceSection = (typeof primaryWorkspaceSections)[number];

export function getWorkspaceSectionFromSearch(search: string): WorkspaceSection | undefined {
  const candidate = new URLSearchParams(search).get("section");
  return primaryWorkspaceSections.find((section) => section === candidate);
}

export const workspaceRouteBySection: Record<WorkspaceSection, string> = {
  fleet: "/",
  hosts: "/devices",
  connect: "/connect",
  alerts: "/operations/alerts",
  jobs: "/operations/jobs",
  device: "/operations/device",
  control: "/operations/control",
  agents: "/agents",
  gateway: "/agents/gateway",
  marketplace: "/marketplace",
  secrets: "/security/secrets",
  environment: "/security/environment",
  audit: "/security/audit",
  settings: "/settings",
  billing: "/settings/billing",
  admin: "/admin",
};

export function getWorkspaceSectionFromURL(
  pathname: string,
  search: string,
): WorkspaceSection | undefined {
  const fromSearch = getWorkspaceSectionFromSearch(search);
  if (fromSearch) return fromSearch;
  if (pathname === "/operations/fleet") return "fleet";
  return Object.entries(workspaceRouteBySection).find(
    ([, path]) => path === pathname,
  )?.[0] as WorkspaceSection | undefined;
}
