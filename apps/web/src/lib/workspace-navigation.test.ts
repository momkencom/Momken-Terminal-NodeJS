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
  { id: "fleet", label: "Fleet overview", keywords: ["overview", "telemetry"] },
  { id: "hosts", label: "Devices", keywords: ["servers", "connector"] },
  { id: "agents", label: "AI agents & MCP", keywords: ["oauth", "tokens"] },
  { id: "alerts", label: "Alerts", keywords: ["notifications", "webhooks"] },
] as const;

test("workspace navigation resolves only supported destinations", () => {
  assert.equal(getWorkspaceItem(items, "hosts")?.label, "Devices");
  assert.equal(getWorkspaceItem(items, "terminal"), undefined);
  assert.equal(getWorkspaceItem(items, "files"), undefined);
});

test("workspace navigation searches labels and keywords without case sensitivity", () => {
  assert.deepEqual(
    filterWorkspaceItems(items, "TELEMETRY").map((item) => item.id),
    ["fleet"],
  );
  assert.deepEqual(filterWorkspaceItems(items, "  "), items);
});

test("primary workspace navigation focuses on Fleet, Agent devices, and MCP", async () => {
  const { primaryWorkspaceSections } = await import("./workspace-navigation.ts");
  assert.deepEqual(primaryWorkspaceSections, [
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
  ]);
  assert.equal(primaryWorkspaceSections.includes("terminal" as never), false);
  assert.equal(primaryWorkspaceSections.includes("files" as never), false);
});

test("resolves a valid workspace section from a deep link", () => {
  assert.equal(getWorkspaceSectionFromSearch("?section=settings"), "settings");
  assert.equal(getWorkspaceSectionFromSearch("?section=hosts"), "hosts");
  assert.equal(getWorkspaceSectionFromSearch("?section=fleet"), "fleet");
  assert.equal(getWorkspaceSectionFromSearch("?section=secrets"), "secrets");
  assert.equal(getWorkspaceSectionFromSearch("?section=environment"), "environment");
});

test("ignores unknown or removed workspace section deep links", () => {
  assert.equal(getWorkspaceSectionFromSearch("?section=terminal"), undefined);
  assert.equal(getWorkspaceSectionFromSearch("?section=files"), undefined);
  assert.equal(getWorkspaceSectionFromSearch("?section=unknown_sec"), undefined);
  assert.equal(getWorkspaceSectionFromSearch(""), undefined);
});

test("secrets and environment are valid deep-linked workspace destinations", async () => {
  const { primaryWorkspaceSections } = await import("./workspace-navigation.ts");
  assert.equal(primaryWorkspaceSections.includes("secrets" as never), true);
  assert.equal(primaryWorkspaceSections.includes("environment" as never), true);
  assert.equal(getWorkspaceSectionFromSearch("?section=secrets"), "secrets");
  assert.equal(getWorkspaceSectionFromSearch("?section=environment"), "environment");
});

test("workspace destinations have stable shareable paths with / as fleet home", () => {
  assert.equal(workspaceRouteBySection.fleet, "/");
  assert.equal(workspaceRouteBySection.hosts, "/devices");
  assert.equal(workspaceRouteBySection.gateway, "/agents/gateway");
  assert.equal(workspaceRouteBySection.secrets, "/security/secrets");
  assert.equal(workspaceRouteBySection.audit, "/security/audit");
  assert.equal(workspaceRouteBySection.alerts, "/operations/alerts");
  assert.equal(workspaceRouteBySection.control, "/operations/control");
  assert.equal(workspaceRouteBySection.jobs, "/operations/jobs");
  assert.equal(getWorkspaceSectionFromURL("/", ""), "fleet");
  assert.equal(getWorkspaceSectionFromURL("/operations/fleet", ""), "fleet");
  assert.equal(getWorkspaceSectionFromURL("/devices", ""), "hosts");
  assert.equal(getWorkspaceSectionFromURL("/agents/gateway", ""), "gateway");
  assert.equal(getWorkspaceSectionFromURL("/terminal", ""), undefined);
  assert.equal(getWorkspaceSectionFromURL("/files", ""), undefined);
  assert.equal(getWorkspaceSectionFromURL("/security/environment", ""), "environment");
  assert.equal(getWorkspaceSectionFromURL("/security/audit", ""), "audit");
  assert.equal(getWorkspaceSectionFromURL("/operations/alerts", ""), "alerts");
  assert.equal(getWorkspaceSectionFromURL("/operations/control", ""), "control");
});

test("query deep links take precedence and unknown paths are ignored", () => {
  assert.equal(getWorkspaceSectionFromURL("/", "?section=agents"), "agents");
  assert.equal(getWorkspaceSectionFromURL("/unknown", ""), undefined);
});
