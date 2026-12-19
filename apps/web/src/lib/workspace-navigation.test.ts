import test from "node:test";
import assert from "node:assert/strict";
import {
  filterWorkspaceItems,
  getWorkspaceSectionFromSearch,
  getWorkspaceSectionFromURL,
  workspaceRouteBySection,
  getWorkspaceItem,
} from "./workspace-navigation.ts";

const items = [
  { id: "hosts", label: "Devices", keywords: ["servers", "ssh"] },
  { id: "terminal", label: "Terminal", keywords: ["shell", "pty"] },
  { id: "files", label: "Files", keywords: ["sftp", "browser"] },
  { id: "agents", label: "AI agents & MCP", keywords: ["oauth", "tokens"] },
] as const;

test("workspace navigation resolves only supported destinations", () => {
  assert.equal(getWorkspaceItem(items, "files")?.label, "Files");
  assert.equal(getWorkspaceItem(items, "settings"), undefined);
});

test("workspace navigation searches labels and keywords without case sensitivity", () => {
  assert.deepEqual(
    filterWorkspaceItems(items, "SFTP").map((item) => item.id),
    ["files"],
  );
  assert.deepEqual(filterWorkspaceItems(items, "  "), items);
});

test("primary workspace navigation focuses on Agent and infrastructure operations", async () => {
  const { primaryWorkspaceSections } = await import("./workspace-navigation.ts");
  assert.deepEqual(primaryWorkspaceSections, [
    "connect",
    "hosts",
    "terminal",
    "files",
    "agents",
    "gateway",
    "fleet",
    "alerts",
    "device",
    "control",
    "docker",
    "processes",
    "systemctl",
    "nginx",
    "coolify",
    "databases",
    "jobs",
    "secrets",
    "environment",
    "audit",
    "settings",
  ]);
  assert.equal(primaryWorkspaceSections.includes("terminal" as never), true);
  assert.equal(primaryWorkspaceSections.includes("files" as never), true);
});



test("resolves a valid workspace section from a deep link", () => {
  assert.equal(getWorkspaceSectionFromSearch("?section=settings"), "settings");
  assert.equal(getWorkspaceSectionFromSearch("?section=hosts"), "hosts");
  assert.equal(getWorkspaceSectionFromSearch("?section=terminal"), "terminal");
  assert.equal(getWorkspaceSectionFromSearch("?section=files"), "files");
  assert.equal(getWorkspaceSectionFromSearch("?section=secrets"), "secrets");
  assert.equal(getWorkspaceSectionFromSearch("?section=environment"), "environment");
});

test("ignores unknown workspace section deep links", () => {
  assert.equal(getWorkspaceSectionFromSearch("?section=admin"), undefined);
  assert.equal(getWorkspaceSectionFromSearch(""), undefined);
});


test("secrets and environment are valid deep-linked workspace destinations", async () => {
  const { primaryWorkspaceSections } = await import("./workspace-navigation.ts");
  assert.equal(primaryWorkspaceSections.includes("secrets" as never), true);
  assert.equal(primaryWorkspaceSections.includes("environment" as never), true);
  assert.equal(getWorkspaceSectionFromSearch("?section=secrets"), "secrets");
  assert.equal(getWorkspaceSectionFromSearch("?section=environment"), "environment");
});

test("workspace destinations have stable shareable paths", () => {
  assert.equal(workspaceRouteBySection.hosts, "/devices");
  assert.equal(workspaceRouteBySection.gateway, "/agents/gateway");
  assert.equal(workspaceRouteBySection.terminal, "/terminal");
  assert.equal(workspaceRouteBySection.files, "/files");
  assert.equal(workspaceRouteBySection.secrets, "/security/secrets");
  assert.equal(workspaceRouteBySection.audit, "/security/audit");
  assert.equal(workspaceRouteBySection.docker, "/operations/docker");
  assert.equal(workspaceRouteBySection.fleet, "/operations/fleet");
  assert.equal(workspaceRouteBySection.alerts, "/operations/alerts");
  assert.equal(workspaceRouteBySection.control, "/operations/control");
  assert.equal(workspaceRouteBySection.systemctl, "/operations/systemctl");
  assert.equal(workspaceRouteBySection.nginx, "/operations/nginx");
  assert.equal(workspaceRouteBySection.coolify, "/operations/coolify");
  assert.equal(workspaceRouteBySection.jobs, "/operations/jobs");
  assert.equal(getWorkspaceSectionFromURL("/devices", ""), "hosts");
  assert.equal(getWorkspaceSectionFromURL("/agents/gateway", ""), "gateway");
  assert.equal(getWorkspaceSectionFromURL("/terminal", ""), "terminal");
  assert.equal(getWorkspaceSectionFromURL("/files", ""), "files");
  assert.equal(getWorkspaceSectionFromURL("/security/environment", ""), "environment");
  assert.equal(getWorkspaceSectionFromURL("/security/audit", ""), "audit");
  assert.equal(getWorkspaceSectionFromURL("/operations/fleet", ""), "fleet");
  assert.equal(getWorkspaceSectionFromURL("/operations/alerts", ""), "alerts");
  assert.equal(getWorkspaceSectionFromURL("/operations/processes", ""), "processes");
  assert.equal(getWorkspaceSectionFromURL("/operations/nginx", ""), "nginx");
  assert.equal(getWorkspaceSectionFromURL("/operations/coolify", ""), "coolify");
  assert.equal(getWorkspaceSectionFromURL("/operations/systemctl", ""), "systemctl");
  assert.equal(getWorkspaceSectionFromURL("/operations/control", ""), "control");
});

test("query deep links take precedence and unknown paths are ignored", () => {
  assert.equal(getWorkspaceSectionFromURL("/", "?section=agents"), "agents");
  assert.equal(getWorkspaceSectionFromURL("/unknown", ""), undefined);
});
