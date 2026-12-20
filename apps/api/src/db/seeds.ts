import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type Database from "better-sqlite3";
import * as schema from "./schema";
import { hashPassword, sha256Hex } from "../common/crypto";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import type { AppDatabase } from "./index";

export interface DemoAccountDefinition {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user" | "auditor";
  defaultPassword: string;
  title: {
    en: string;
    ar: string;
  };
  description: {
    en: string;
    ar: string;
  };
  badge: string;
  avatarInitials: string;
}

export const DEMO_ACCOUNTS: DemoAccountDefinition[] = [
  {
    id: "admin",
    email: "admin@momken.local",
    name: "Momken Admin",
    role: "admin",
    defaultPassword: "MomkenDemo#2026!",
    title: {
      en: "Infrastructure Administrator",
      ar: "مدير البنية التحتية والأنظمة",
    },
    description: {
      en: "Full administrative control, Connector Agent fleet, secrets vault, and MCP authorization.",
      ar: "تحكم إداري كامل، أسطول وكلاء الاتصال، خزينة الأسرار، وتفويض بروتوكول MCP.",
    },
    badge: "Admin",
    avatarInitials: "AD",
  },
  {
    id: "devops",
    email: "devops@momken.local",
    name: "DevOps Lead",
    role: "user",
    defaultPassword: "MomkenDemo#2026!",
    title: {
      en: "DevOps & Platform Engineer",
      ar: "مهندس العمليات والمنصات",
    },
    description: {
      en: "Connector Agent orchestration, CI/CD runners, automated remote jobs, and agent sessions.",
      ar: "إدارة وكلاء الاتصال، بيئات التكامل المستمر، تشغيل المهام المؤتمتة، وجلسات الوكيل.",
    },
    badge: "DevOps",
    avatarInitials: "DO",
  },
  {
    id: "auditor",
    email: "auditor@momken.local",
    name: "Compliance Auditor",
    role: "auditor",
    defaultPassword: "MomkenDemo#2026!",
    title: {
      en: "Security & Compliance Auditor",
      ar: "مدقق الأمن والامتثال الرقمي",
    },
    description: {
      en: "Audit trail inspection, Connector Agent governance, compliance review, and MCP policies.",
      ar: "فحص سجلات التدقيق، حوكمة وكلاء الاتصال، مراجعة الامتثال، وسياسات MCP.",
    },
    badge: "Auditor",
    avatarInitials: "AU",
  },
];

export function seedDemoAccounts(db: AppDatabase, sqlite: Database.Database): void {
  const encKey = getEncryptionKey();
  const now = new Date().toISOString();

  for (const account of DEMO_ACCOUNTS) {
    const existingUser = db
      .select({ id: schema.users.id, passwordHash: schema.users.passwordHash })
      .from(schema.users)
      .where(eq(schema.users.email, account.email))
      .get();

    let userId: string;

    if (!existingUser) {
      userId = crypto.randomUUID();
      db.insert(schema.users)
        .values({
          id: userId,
          email: account.email,
          name: account.name,
          passwordHash: hashPassword(account.defaultPassword),
          isActive: true,
          role: account.role,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } else {
      userId = existingUser.id;
      // Ensure password hash is set to the standard demo password so logins succeed consistently
      db.update(schema.users)
        .set({
          name: account.name,
          passwordHash: hashPassword(account.defaultPassword),
          role: account.role,
          isActive: true,
          updatedAt: now,
        })
        .where(eq(schema.users.id, userId))
        .run();
    }

    // Check if user already has seeded hosts
    const existingHostsCount = sqlite
      .prepare(`SELECT count(*) as count FROM hosts WHERE user_id = ?`)
      .get(userId) as { count: number };

    if (existingHostsCount.count === 0) {
      seedUserInfrastructure(db, userId, account.id, encKey, now);
    }
  }

  // Also support legacy alias admin@momken.com if referenced
  const legacyAdmin = db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, "admin@momken.com"))
    .get();

  if (legacyAdmin) {
    db.update(schema.users)
      .set({
        passwordHash: hashPassword("MomkenDemo#2026!"),
        role: "admin",
        isActive: true,
        updatedAt: now,
      })
      .where(eq(schema.users.id, legacyAdmin.id))
      .run();
  }
}

function seedUserInfrastructure(
  db: AppDatabase,
  userId: string,
  accountKind: string,
  encKey: Buffer,
  now: string,
): void {
  if (accountKind === "admin") {
    // 1. Folders
    const prodFolderId = crypto.randomUUID();
    const edgeFolderId = crypto.randomUUID();
    db.insert(schema.hostFolders)
      .values([
        { id: prodFolderId, userId, name: "Production Nodes", createdAt: now },
        { id: edgeFolderId, userId, name: "Edge Gateways & Nodes", createdAt: now },
      ])
      .run();

    // 2. Agent Hosts
    const prodAgentHostId = crypto.randomUUID();
    const k8sHostId = crypto.randomUUID();
    const edgeHostId = crypto.randomUUID();

    db.insert(schema.hosts)
      .values([
        {
          id: prodAgentHostId,
          userId,
          folderId: prodFolderId,
          name: "prod-core-agent-01",
          hostname: "10.0.1.5",
          port: 0,
          username: "agent",
          authType: "agent",
          tags: ["production", "agent", "tier-1"],
          notes: "Primary production Linux node managed over outbound Momken Connector Agent.",
          connectionType: "agent",
          agentTokenHash: sha256Hex(`agent-token-admin-core-${userId}`),
          agentLastSeenAt: now,
          agentVersion: "1.4.0",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: k8sHostId,
          userId,
          folderId: prodFolderId,
          name: "prod-app-cluster-01",
          hostname: "10.0.1.20",
          port: 0,
          username: "agent",
          authType: "agent",
          tags: ["production", "k8s-node", "worker"],
          notes: "Production worker node connected via Momken Outbound Agent.",
          connectionType: "agent",
          agentTokenHash: sha256Hex(`agent-token-admin-k8s-${userId}`),
          agentLastSeenAt: now,
          agentVersion: "1.4.0",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: edgeHostId,
          userId,
          folderId: edgeFolderId,
          name: "edge-gateway-01",
          hostname: "192.168.10.1",
          port: 0,
          username: "agent",
          authType: "agent",
          tags: ["edge", "iot-gateway", "agent"],
          notes: "Industrial edge gateway running Momken Outbound Agent v1.4.",
          connectionType: "agent",
          agentTokenHash: sha256Hex(`agent-token-admin-${userId}`),
          agentLastSeenAt: now,
          agentVersion: "1.4.0",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 4. Secrets
    db.insert(schema.secrets)
      .values([
        {
          id: crypto.randomUUID(),
          userId,
          name: "PROD_DB_REPLICA_KEY",
          description: "Replication secret for high-availability database cluster",
          type: "api_key",
          scope: "global",
          valueCiphertext: encryptSecret(encKey, "postgres://replica:db_pass_9921@10.0.1.50/momken"),
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: crypto.randomUUID(),
          userId,
          name: "EDGE_TLS_WILDCARD_TOKEN",
          description: "Automated ACME DNS renewal token for *.internal.momken.com",
          type: "token",
          scope: "global",
          valueCiphertext: encryptSecret(encKey, "acme_v2_token_edge_dns_auto_renewal_9981"),
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 5. Local MCP Server
    const mcpServerId = crypto.randomUUID();
    db.insert(schema.localMcpServers)
      .values({
        id: mcpServerId,
        ownerUserId: userId,
        name: "Infra Health & Metrics MCP",
        description: "System metrics probe and telemetry inspector for production devices",
        target: "device",
        hostId: prodAgentHostId,
        command: "momken-mcp-health",
        argsCiphertext: encryptSecret(encKey, "[]"),
        workingDirectory: "/opt/momken",
        environmentCiphertext: encryptSecret(encKey, "{}"),
        enabled: true,
        approvalRequired: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // 6. Audit Events
    db.insert(schema.auditEvents)
      .values([
        {
          userId,
          actorType: "user",
          action: "auth.login",
          resourceType: "session",
          resourceId: "web_session_initial",
          metadata: { method: "web_session", ip: "10.0.0.100" },
          createdAt: now,
        },
        {
          userId,
          actorType: "user",
          action: "agent.enrolled",
          resourceType: "host",
          resourceId: prodAgentHostId,
          metadata: { hostname: "10.0.1.5", name: "prod-core-agent-01" },
          createdAt: now,
        },
      ])
      .run();
  } else if (accountKind === "devops") {
    // 1. Folders
    const stageFolderId = crypto.randomUUID();
    const sandboxFolderId = crypto.randomUUID();
    db.insert(schema.hostFolders)
      .values([
        { id: stageFolderId, userId, name: "Staging & CI Environments", createdAt: now },
        { id: sandboxFolderId, userId, name: "Microservices Sandbox", createdAt: now },
      ])
      .run();

    // 2. Agent Hosts
    const runnerHostId = crypto.randomUUID();
    const sandboxHostId = crypto.randomUUID();
    const armHostId = crypto.randomUUID();

    db.insert(schema.hosts)
      .values([
        {
          id: runnerHostId,
          userId,
          folderId: stageFolderId,
          name: "stage-runner-01",
          hostname: "10.0.2.15",
          port: 0,
          username: "agent",
          authType: "agent",
          tags: ["staging", "ci-runner", "agent"],
          notes: "Automated test runner and staging build executor via Outbound Agent.",
          connectionType: "agent",
          agentTokenHash: sha256Hex(`agent-token-devops-runner-${userId}`),
          agentLastSeenAt: now,
          agentVersion: "1.4.0",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: sandboxHostId,
          userId,
          folderId: sandboxFolderId,
          name: "sandbox-node-01",
          hostname: "10.0.2.30",
          port: 0,
          username: "agent",
          authType: "agent",
          tags: ["sandbox", "staging", "ephemeral"],
          notes: "Ephemeral developer sandbox running Momken Outbound Agent.",
          connectionType: "agent",
          agentTokenHash: sha256Hex(`agent-token-devops-sandbox-${userId}`),
          agentLastSeenAt: now,
          agentVersion: "1.4.0",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: armHostId,
          userId,
          folderId: stageFolderId,
          name: "arm-build-agent-01",
          hostname: "10.0.2.45",
          port: 0,
          username: "agent",
          authType: "agent",
          tags: ["agent", "outbound", "arm64"],
          notes: "Outbound agent executing CI compile and test steps.",
          connectionType: "agent",
          agentTokenHash: sha256Hex(`agent-token-devops-${userId}`),
          agentLastSeenAt: now,
          agentVersion: "1.4.0",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 4. Remote Jobs
    const jobId1 = crypto.randomUUID();
    const jobId2 = crypto.randomUUID();
    const hourAgo = new Date(Date.now() - 3600000).toISOString();
    const hourAgoFinished = new Date(Date.now() - 3570000).toISOString();
    const dayAgo = new Date(Date.now() - 86400000).toISOString();
    const dayAgoFinished = new Date(Date.now() - 86380000).toISOString();

    db.insert(schema.remoteJobs)
      .values([
        {
          id: jobId1,
          userId,
          tokenId: "web-console",
          hostId: runnerHostId,
          command: "npm run build && npm test",
          status: "success",
          output: "Build complete in 2.1s\nVerification test suite: 42 passed in 3.4s\nAll checks passed.",
          exitCode: 0,
          startedAt: hourAgo,
          finishedAt: hourAgoFinished,
        },
        {
          id: jobId2,
          userId,
          tokenId: "web-console",
          hostId: sandboxHostId,
          command: "df -h / && uptime",
          status: "success",
          output: "Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1       120G   38G   82G  32% /\nup 14 days, 03:22, load average: 0.18, 0.21, 0.19",
          exitCode: 0,
          startedAt: dayAgo,
          finishedAt: dayAgoFinished,
        },
      ])
      .run();

    // 5. Secrets
    db.insert(schema.secrets)
      .values({
        id: crypto.randomUUID(),
        userId,
        name: "CI_ARTIFACT_TOKEN",
        description: "Read/write token for build artifact storage",
        type: "token",
        scope: "staging",
        valueCiphertext: encryptSecret(encKey, "art_pat_staging_runner_token_488219"),
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // 6. Audit Events
    db.insert(schema.auditEvents)
      .values({
        userId,
        actorType: "user",
        action: "job.execute",
        resourceType: "remote_job",
        resourceId: jobId1,
        metadata: { command: "npm run build && npm test" },
        createdAt: now,
      })
      .run();
  } else if (accountKind === "auditor") {
    // 1. Folders
    const auditFolderId = crypto.randomUUID();
    db.insert(schema.hostFolders)
      .values({
        id: auditFolderId,
        userId,
        name: "Audit Scope & Monitored Targets",
        createdAt: now,
      })
      .run();

    // 2. Agent Hosts
    const complianceHostId = crypto.randomUUID();
    const vaultHostId = crypto.randomUUID();

    db.insert(schema.hosts)
      .values([
        {
          id: complianceHostId,
          userId,
          folderId: auditFolderId,
          name: "compliance-audit-node-01",
          hostname: "10.0.3.100",
          port: 0,
          username: "agent",
          authType: "agent",
          tags: ["compliance", "pci-dss", "audit-scope"],
          notes: "Regulated PCI-DSS in-scope node connected via Outbound Agent with strict audit forwarding.",
          connectionType: "agent",
          agentTokenHash: sha256Hex(`agent-token-auditor-comp-${userId}`),
          agentLastSeenAt: now,
          agentVersion: "1.4.0",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: vaultHostId,
          userId,
          folderId: auditFolderId,
          name: "security-vault-monitor",
          hostname: "10.0.3.150",
          port: 0,
          username: "agent",
          authType: "agent",
          tags: ["vault", "security", "hsm"],
          notes: "Security gateway monitored via Outbound Agent.",
          connectionType: "agent",
          agentTokenHash: sha256Hex(`agent-token-auditor-vault-${userId}`),
          agentLastSeenAt: now,
          agentVersion: "1.4.0",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 3. Audit Events
    db.insert(schema.auditEvents)
      .values([
        {
          userId,
          actorType: "user",
          action: "audit.export",
          resourceType: "audit_log",
          metadata: { range: "30d", format: "json" },
          createdAt: now,
        },
        {
          userId,
          actorType: "user",
          action: "agent.enrolled",
          resourceType: "host",
          resourceId: complianceHostId,
          metadata: { agent_version: "1.4.0" },
          createdAt: now,
        },
        {
          userId,
          actorType: "user",
          action: "policy.compliance_check",
          resourceType: "policy",
          metadata: { status: "passed", framework: "ISO-27001" },
          createdAt: now,
        },
      ])
      .run();
  }
}
