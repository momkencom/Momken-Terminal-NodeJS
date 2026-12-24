"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Check,
  Copy,
  CreditCard,
  Globe,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Store,
  Trash2,
  Unlink,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SystemStatusWidget } from "@/components/admin/system-status-widget";
import { useLocale } from "@/lib/preferences";
import type { SseConnectionState } from "@/lib/sse-reconnect";

type AdminTab = "overview" | "users" | "plans" | "marketplace" | "oauth" | "connections" | "gateways" | "audit";

interface UsagePoint {
  date: string;
  label: string;
  calls: number;
  blocked: number;
}

interface PlanDistPoint {
  plan_id: string;
  name: string;
  subscribers: number;
  mrr_cents: number;
}

interface AdminOverview {
  users_total: number;
  users_active: number;
  admins_count: number;
  plans_count: number;
  estimated_mrr_cents: number;
  marketplace_apps_total: number;
  marketplace_apps_verified: number;
  marketplace_installs_total: number;
  oauth_providers_total: number;
  oauth_providers_configured: number;
  connections_active: number;
  connections_needs_reauth: number;
  gateways_total: number;
  upstreams_total: number;
  circuits_open: number;
  devices_total: number;
  agents_online?: number;
  active_alerts?: number;
  running_jobs?: number;
  gateway_calls_24h: number;
  firewall_blocks_24h: number;
  pending_approvals: number;
  usage_series?: UsagePoint[];
  plan_distribution?: PlanDistPoint[];
  updated_at?: string;
}

interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  is_active: boolean;
  plan_id: string | null;
  plan_name: string | null;
  subscription_status: string;
  devices_count: number;
  gateways_count: number;
  created_at: string;
}

interface AdminPlanRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  monthly_price_cents: number;
  max_devices: number;
  max_gateways: number;
  max_upstreams: number;
  max_calls_per_min: number;
  is_active: boolean;
  active_subscribers: number;
}

interface AdminMarketplaceRow {
  id: string;
  name: string;
  slug: string;
  category: string;
  app_type: "mcp" | "openapi";
  description: string;
  endpoint_url: string;
  auth_type: string;
  tool_count: number;
  verified: boolean;
  downloads_count: number;
}

interface AdminOAuthProviderRow {
  id: string;
  app_id: string;
  app_name: string;
  app_slug: string;
  provider_key: string;
  provider_kind: "oauth2" | "github_app" | "oauth2_pkce";
  authorize_url: string;
  token_url: string;
  revoke_url: string;
  userinfo_url: string;
  client_id: string;
  has_client_secret: boolean;
  env_prefix: string;
  configured: boolean;
  source: "database" | "env" | "unconfigured";
  default_scopes: string[];
  use_pkce: boolean;
  enabled: boolean;
  callback_url: string;
  active_connections: number;
  needs_reauth_connections: number;
}

interface AdminOAuthConnectionRow {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  app_id: string;
  app_name: string;
  provider_key: string;
  external_account_label: string;
  scopes: string[];
  status: string;
  expires_at: string | null;
  last_error: string;
  updated_at: string;
}

interface AdminGatewayRow {
  id: string;
  name: string;
  slug: string;
  owner_email: string;
  default_policy: string;
  rate_limit_per_min: number;
  enabled: boolean;
  firewall_enabled: boolean;
}

interface AdminGatewayUpstreamRow {
  id: string;
  name: string;
  slug: string;
  transport: string;
  circuit_state: string;
  consecutive_failures: number;
  circuit_breaker_threshold: number;
  last_error: string;
  owner_email: string;
}

interface AdminAuditRow {
  id: number;
  user_email: string;
  actor_type: string;
  action: string;
  resource_type: string;
  created_at: string;
}

export function EmbeddedAdminConsole() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { profile } = useWorkspace();
  const isAdmin = profile.role === "admin" || profile.role === "super_admin";

  const [tab, setTab] = useState<AdminTab>("overview");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusRefreshNonce, setStatusRefreshNonce] = useState(0);
  const [streamState, setStreamState] = useState<SseConnectionState | null>(null);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [plans, setPlans] = useState<AdminPlanRow[]>([]);
  const [marketplace, setMarketplace] = useState<AdminMarketplaceRow[]>([]);
  const [oauthProviders, setOauthProviders] = useState<AdminOAuthProviderRow[]>([]);
  const [connections, setConnections] = useState<AdminOAuthConnectionRow[]>([]);
  const [gateways, setGateways] = useState<AdminGatewayRow[]>([]);
  const [gatewayUpstreams, setGatewayUpstreams] = useState<AdminGatewayUpstreamRow[]>([]);
  const [circuitFilter, setCircuitFilter] = useState<"open" | "all">("all");
  const [pendingResetUpstream, setPendingResetUpstream] = useState<AdminGatewayUpstreamRow | null>(null);
  const [resettingCircuit, setResettingCircuit] = useState(false);
  const [audit, setAudit] = useState<AdminAuditRow[]>([]);
  const [copiedCallback, setCopiedCallback] = useState(false);

  // Create User modal
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [uName, setUName] = useState("");
  const [uEmail, setUEmail] = useState("");
  const [uPassword, setUPassword] = useState("");
  const [uRole, setURole] = useState("user");
  const [uPlanId, setUPlanId] = useState("plan_free");
  const [creatingUser, setCreatingUser] = useState(false);

  // New plan form
  const [newPlanName, setNewPlanName] = useState("");
  const [newPlanPrice, setNewPlanPrice] = useState("49");
  const [newPlanDevices, setNewPlanDevices] = useState("10");

  // New marketplace app form
  const [newAppName, setNewAppName] = useState("");
  const [newAppUrl, setNewAppUrl] = useState("");
  const [newAppType, setNewAppType] = useState<"mcp" | "openapi">("mcp");
  const [newAppAuth, setNewAppAuth] = useState("api_key");

  // OAuth Provider editor
  const [editingProvider, setEditingProvider] = useState<AdminOAuthProviderRow | null>(null);
  const [pKind, setPKind] = useState<"oauth2" | "github_app" | "oauth2_pkce">("oauth2");
  const [pClientId, setPClientId] = useState("");
  const [pClientSecret, setPClientSecret] = useState("");
  const [pEnvPrefix, setPEnvPrefix] = useState("");
  const [pAuthorizeUrl, setPAuthorizeUrl] = useState("");
  const [pTokenUrl, setPTokenUrl] = useState("");
  const [pUserinfoUrl, setPUserinfoUrl] = useState("");
  const [pRevokeUrl, setPRevokeUrl] = useState("");
  const [pScopes, setPScopes] = useState("");
  const [pUsePkce, setPUsePkce] = useState(true);
  const [pEnabled, setPEnabled] = useState(true);
  const [savingProvider, setSavingProvider] = useState(false);

  const handleOperationalUpdate = useCallback((payload: unknown) => {
    if (!payload || typeof payload !== "object") return;
    const next = payload as Partial<AdminOverview>;
    if (typeof next.users_total !== "number") return;
    setOverview((prev) => ({
      ...(prev ?? ({} as AdminOverview)),
      ...(next as AdminOverview),
    }));
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, uRes, pRes, mRes, oRes, cRes, gRes, upRes, aRes] = await Promise.all([
        fetch("/api/v1/admin/overview", { cache: "no-store" }),
        fetch("/api/v1/admin/users", { cache: "no-store" }),
        fetch("/api/v1/admin/plans", { cache: "no-store" }),
        fetch("/api/v1/admin/marketplace", { cache: "no-store" }),
        fetch("/api/v1/admin/oauth-providers", { cache: "no-store" }),
        fetch("/api/v1/admin/oauth-connections", { cache: "no-store" }),
        fetch("/api/v1/admin/gateways", { cache: "no-store" }),
        fetch("/api/v1/admin/gateways/upstreams", { cache: "no-store" }),
        fetch("/api/v1/admin/audit", { cache: "no-store" }),
      ]);
      if (ovRes.status === 403) {
        setError(ar ? "يتطلب الوصول صلاحية admin أو super_admin." : "Administrator privileges required.");
        return;
      }
      if (!ovRes.ok) throw new Error(`HTTP ${ovRes.status}`);
      setOverview(await ovRes.json());
      setUsers(uRes.ok ? await uRes.json() : []);
      setPlans(pRes.ok ? await pRes.json() : []);
      setMarketplace(mRes.ok ? await mRes.json() : []);
      setOauthProviders(oRes.ok ? await oRes.json() : []);
      setConnections(cRes.ok ? await cRes.json() : []);
      setGateways(gRes.ok ? await gRes.json() : []);
      if (upRes.ok) {
        const upRows = (await upRes.json()) as AdminGatewayUpstreamRow[];
        setGatewayUpstreams(upRows);
        setCircuitFilter((prev) =>
          prev === "open" && !upRows.some((r) => r.circuit_state === "open") ? "all" : prev,
        );
      } else {
        setGatewayUpstreams([]);
      }
      setAudit(aRes.ok ? await aRes.json() : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : ar ? "تعذر تحميل بيانات الإدارة" : "Failed to load admin data");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    (async () => {
      try {
        const [ovRes, uRes, pRes, mRes, oRes, cRes, gRes, upRes, aRes] = await Promise.all([
          fetch("/api/v1/admin/overview", { cache: "no-store" }),
          fetch("/api/v1/admin/users", { cache: "no-store" }),
          fetch("/api/v1/admin/plans", { cache: "no-store" }),
          fetch("/api/v1/admin/marketplace", { cache: "no-store" }),
          fetch("/api/v1/admin/oauth-providers", { cache: "no-store" }),
          fetch("/api/v1/admin/oauth-connections", { cache: "no-store" }),
          fetch("/api/v1/admin/gateways", { cache: "no-store" }),
          fetch("/api/v1/admin/gateways/upstreams", { cache: "no-store" }),
          fetch("/api/v1/admin/audit", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (ovRes.status === 403) {
          setError(ar ? "يتطلب الوصول صلاحية admin أو super_admin." : "Administrator privileges required.");
          return;
        }
        if (!ovRes.ok) throw new Error(`HTTP ${ovRes.status}`);
        const [ovData, uData, pData, mData, oData, cData, gData, upData, aData] = await Promise.all([
          ovRes.json(),
          uRes.ok ? uRes.json() : [],
          pRes.ok ? pRes.json() : [],
          mRes.ok ? mRes.json() : [],
          oRes.ok ? oRes.json() : [],
          cRes.ok ? cRes.json() : [],
          gRes.ok ? gRes.json() : [],
          upRes.ok ? upRes.json() : [],
          aRes.ok ? aRes.json() : [],
        ]);
        if (cancelled) return;
        setOverview(ovData);
        setUsers(uData);
        setPlans(pData);
        setMarketplace(mData);
        setOauthProviders(oData);
        setConnections(cData);
        setGateways(gData);
        setGatewayUpstreams(upData);
        if (Array.isArray(upData) && upData.some((r: AdminGatewayUpstreamRow) => r.circuit_state === "open")) {
          setCircuitFilter("open");
        }
        setAudit(aData);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : ar ? "تعذر تحميل بيانات الإدارة" : "Failed to load admin data");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, ar]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q),
    );
  }, [users, search]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    try {
      const res = await fetch("/api/v1/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: uName.trim(),
          email: uEmail.trim(),
          password: uPassword,
          role: uRole,
          plan_id: uPlanId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? "تم إنشاء المستخدم" : "User created");
      setCreateUserOpen(false);
      setUName("");
      setUEmail("");
      setUPassword("");
      setURole("user");
      setUPlanId("plan_free");
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل إنشاء المستخدم" : "Failed to create user");
    } finally {
      setCreatingUser(false);
    }
  }

  async function updateUser(userId: string, patch: Record<string, unknown>) {
    const res = await fetch(`/api/v1/admin/users/${userId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.message || `HTTP ${res.status}`);
      return;
    }
    toast.success(ar ? "تم تحديث المستخدم" : "User updated");
    await loadAll();
  }

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    if (!newPlanName.trim()) return;
    const res = await fetch("/api/v1/admin/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newPlanName.trim(),
        monthly_price_cents: Math.round(Number(newPlanPrice || 0) * 100),
        max_devices: Number(newPlanDevices || 5),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.message || `HTTP ${res.status}`);
      return;
    }
    setNewPlanName("");
    toast.success(ar ? "تمت إضافة الباقة" : "Plan created");
    await loadAll();
  }

  async function handleDeletePlan(planId: string) {
    const res = await fetch(`/api/v1/admin/plans/${planId}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.message || `HTTP ${res.status}`);
      return;
    }
    toast.success(ar ? "تم حذف الباقة" : "Plan deleted");
    await loadAll();
  }

  async function handleCreateMarketplaceApp(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/admin/marketplace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newAppName.trim(),
        endpoint_url: newAppUrl.trim(),
        app_type: newAppType,
        auth_type: newAppAuth,
        verified: true,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.message || `HTTP ${res.status}`);
      return;
    }
    setNewAppName("");
    setNewAppUrl("");
    toast.success(ar ? "تم نشر التطبيق" : "Marketplace app published");
    await loadAll();
  }

  async function handleToggleVerified(app: AdminMarketplaceRow) {
    const res = await fetch(`/api/v1/admin/marketplace/${app.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verified: !app.verified }),
    });
    if (!res.ok) {
      toast.error(`HTTP ${res.status}`);
      return;
    }
    await loadAll();
  }

  async function handleDeleteApp(appId: string) {
    const res = await fetch(`/api/v1/admin/marketplace/${appId}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error(`HTTP ${res.status}`);
      return;
    }
    toast.success(ar ? "تم حذف التطبيق" : "App removed");
    await loadAll();
  }

  async function handleForceDisconnect(connectionId: string) {
    const res = await fetch(`/api/v1/admin/oauth-connections/${connectionId}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.message || `HTTP ${res.status}`);
      return;
    }
    toast.success(ar ? "تم فرض فصل الحساب وإلغاء الرموز" : "Account force-disconnected and tokens revoked");
    await loadAll();
  }

  function openProviderEditor(p: AdminOAuthProviderRow) {
    setEditingProvider(p);
    setPKind(p.provider_kind);
    setPClientId(p.client_id);
    setPClientSecret("");
    setPEnvPrefix(p.env_prefix);
    setPAuthorizeUrl(p.authorize_url);
    setPTokenUrl(p.token_url);
    setPUserinfoUrl(p.userinfo_url);
    setPRevokeUrl(p.revoke_url);
    setPScopes(p.default_scopes.join(" "));
    setPUsePkce(p.use_pkce);
    setPEnabled(p.enabled);
  }

  async function handleSaveProvider(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProvider) return;
    setSavingProvider(true);
    try {
      const payload: Record<string, unknown> = {
        provider_kind: pKind,
        client_id: pClientId.trim(),
        env_prefix: pEnvPrefix.trim(),
        authorize_url: pAuthorizeUrl.trim(),
        token_url: pTokenUrl.trim(),
        userinfo_url: pUserinfoUrl.trim(),
        revoke_url: pRevokeUrl.trim(),
        default_scopes: pScopes
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        use_pkce: pUsePkce,
        enabled: pEnabled,
      };
      if (pClientSecret.trim()) payload.client_secret = pClientSecret.trim();
      const res = await fetch(`/api/v1/admin/oauth-providers/${editingProvider.app_id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || `HTTP ${res.status}`);
        return;
      }
      toast.success(ar ? "تم حفظ إعدادات المزود" : "OAuth provider saved");
      setEditingProvider(null);
      setPClientSecret("");
      await loadAll();
    } finally {
      setSavingProvider(false);
    }
  }

  async function handleResetSecret(appId: string) {
    const res = await fetch(`/api/v1/admin/oauth-providers/${appId}/reset-secret`, { method: "POST" });
    if (!res.ok) {
      toast.error(`HTTP ${res.status}`);
      return;
    }
    toast.success(ar ? "تم مسح السر المخزن" : "Stored secret cleared");
    await loadAll();
  }

  async function handleCopyCallback(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCallback(true);
      setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  if (!isAdmin) {
    return (
      <Card className="rounded-2xl border-border bg-card shadow-none">
        <CardContent className="py-12 text-center space-y-2">
          <ShieldAlert className="mx-auto size-8 text-amber-500" />
          <h2 className="text-base font-semibold">
            {ar ? "صلاحية غير كافية" : "Administrator Access Required"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {ar
              ? "هذه اللوحة متاحة فقط لحسابات admin و super_admin."
              : "This console is restricted to accounts with the admin or super_admin role."}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {ar
            ? "لوحة إدارة المنصة المركزية للمستخدمين والباقات ومزودي OAuth والبوابات."
            : "Central platform administration console for users, plans, OAuth providers, and gateways."}
        </p>
        <div className="flex w-full flex-wrap items-center gap-2 xl:w-auto xl:shrink-0 xl:flex-nowrap">
          <SystemStatusWidget
            refreshNonce={statusRefreshNonce}
            onOperationalUpdate={handleOperationalUpdate}
            onStreamStateChange={setStreamState}
          />
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => {
              setStatusRefreshNonce((n) => n + 1);
              void loadAll();
            }}
            disabled={loading}
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            {ar ? "تحديث" : "Refresh"}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Tabs value={tab} onValueChange={(v) => setTab(v as AdminTab)} className="min-w-0 space-y-4">
        <TabsList className="flex w-full flex-nowrap justify-start gap-1 overflow-x-auto bg-muted/70 p-1 group-data-horizontal/tabs:h-auto lg:flex-wrap">
          <TabsTrigger value="overview" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:text-sm">
            <Activity className="size-3.5" />
            {ar ? "نظرة عامة" : "Overview"}
          </TabsTrigger>
          <TabsTrigger value="users" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:text-sm">
            <Users className="size-3.5" />
            {ar ? "المستخدمون" : "Users"}
          </TabsTrigger>
          <TabsTrigger value="plans" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:text-sm">
            <CreditCard className="size-3.5" />
            {ar ? "الباقات" : "Plans"}
          </TabsTrigger>
          <TabsTrigger value="marketplace" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:text-sm">
            <Store className="size-3.5" />
            {ar ? "المتجر" : "Marketplace"}
          </TabsTrigger>
          <TabsTrigger value="oauth" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:text-sm">
            <KeyRound className="size-3.5" />
            {ar ? "مزودو OAuth" : "OAuth Providers"}
          </TabsTrigger>
          <TabsTrigger value="connections" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:text-sm">
            <Link2 className="size-3.5" />
            {ar ? "الحسابات المرتبطة" : "Connections"}
          </TabsTrigger>
          <TabsTrigger value="gateways" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:text-sm">
            <Globe className="size-3.5" />
            {ar ? "البوابات" : "Gateways"}
          </TabsTrigger>
          <TabsTrigger value="audit" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:text-sm">
            <ShieldAlert className="size-3.5" />
            {ar ? "التدقيق" : "Audit"}
          </TabsTrigger>
        </TabsList>

        {/* Overview + Real Charts */}
        <TabsContent value="overview" className="space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-foreground">
                <span
                  className={`size-2 rounded-full ${
                    streamState?.status === "reconnecting"
                      ? "bg-amber-500"
                      : streamState?.status === "paused"
                        ? "bg-muted-foreground/45"
                        : "bg-[#10a37f] animate-pulse"
                  }`}
                  aria-hidden="true"
                />
                <span>{ar ? "الحالة التشغيلية المباشرة" : "Live operational status"}</span>
                {streamState?.status === "reconnecting" && (
                  <span className="rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 tabular-nums">
                    {ar
                      ? `إعادة الاتصال (#${streamState.attempt})`
                      : `Reconnecting (#${streamState.attempt})`}
                  </span>
                )}
                {streamState?.status === "paused" && (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {ar ? "متوقف مؤقتاً (غير متصل)" : "Paused (offline)"}
                  </span>
                )}
              </div>
              {overview?.updated_at && (
                <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-muted-foreground tabular-nums" dir="ltr">
                  {new Date(overview.updated_at).toLocaleTimeString("en-GB", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                    hour12: false,
                  })}
                </span>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  label: ar ? "الأجهزة والوكلاء المتصلون" : "Online agents / devices",
                  value: `${overview?.agents_online ?? 0} / ${overview?.devices_total ?? 0}`,
                  tone: (overview?.agents_online ?? 0) > 0 ? "ok" : "muted",
                },
                {
                  label: ar ? "تنبيهات الموارد النشطة" : "Active resource alerts",
                  value: overview?.active_alerts ?? 0,
                  tone: (overview?.active_alerts ?? 0) > 0 ? "warn" : "ok",
                },
                {
                  label: ar ? "المهام قيد التشغيل" : "Running background jobs",
                  value: overview?.running_jobs ?? 0,
                  tone: (overview?.running_jobs ?? 0) > 0 ? "ok" : "muted",
                },
                {
                  label: ar ? "الموافقات / دوائر البوابة المفتوحة" : "Approvals / open circuits",
                  value: `${overview?.pending_approvals ?? 0} / ${overview?.circuits_open ?? 0}`,
                  tone:
                    (overview?.circuits_open ?? 0) > 0 || (overview?.pending_approvals ?? 0) > 0
                      ? "warn"
                      : "ok",
                },
              ].map((item) => (
                <Card key={item.label} className="rounded-2xl border-border bg-card shadow-none">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">{item.label}</p>
                      <span
                        className={`size-2 shrink-0 rounded-full ${
                          item.tone === "warn"
                            ? "bg-amber-500"
                            : item.tone === "ok"
                              ? "bg-[#10a37f]"
                              : "bg-muted-foreground/45"
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums" dir="ltr">
                      {item.value}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: ar ? "إجمالي المستخدمين" : "Total users", value: overview?.users_total ?? 0 },
              {
                label: ar ? "الإيراد الشهري التقديري" : "Estimated MRR",
                value: `$${((overview?.estimated_mrr_cents ?? 0) / 100).toFixed(0)}`,
              },
              {
                label: ar ? "مزودو OAuth المهيؤون" : "OAuth providers ready",
                value: `${overview?.oauth_providers_configured ?? 0}/${overview?.oauth_providers_total ?? 0}`,
              },
              { label: ar ? "حسابات مرتبطة نشطة" : "Active connections", value: overview?.connections_active ?? 0 },
              { label: ar ? "تطبيقات المتجر" : "Marketplace apps", value: overview?.marketplace_apps_total ?? 0 },
              { label: ar ? "استدعاءات البوابة (24س)" : "Gateway calls (24h)", value: overview?.gateway_calls_24h ?? 0 },
              { label: ar ? "حظر جدار الحماية (24س)" : "Firewall blocks (24h)", value: overview?.firewall_blocks_24h ?? 0 },
              { label: ar ? "تحتاج إعادة ربط" : "Needs re-auth", value: overview?.connections_needs_reauth ?? 0 },
              ].map((stat) => (
              <Card key={stat.label} className="rounded-2xl border-border bg-card shadow-none">
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">{stat.label}</p>
                  <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums" dir="ltr">{stat.value}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="rounded-2xl border-border bg-card shadow-none">
              <CardHeader>
                <CardTitle className="text-sm font-semibold">
                  {ar ? "حركة بوابة MCP خلال 7 أيام" : "7-Day Platform MCP Traffic"}
                </CardTitle>
                <CardDescription className="text-xs">
                  {ar
                    ? "بيانات حقيقية من سجل تدقيق البوابة (الطلبات الناجحة مقابل المحظورة)."
                    : "Real calls from the gateway audit log (total vs blocked/errored)."}
                </CardDescription>
              </CardHeader>
              <CardContent dir="ltr">
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview?.usage_series ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} stroke="var(--border)" />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} stroke="var(--border)" />
                      <RechartsTooltip
                        contentStyle={{
                          backgroundColor: "var(--card)",
                          borderColor: "var(--border)",
                          color: "var(--foreground)",
                          borderRadius: "8px",
                          fontSize: "12px",
                        }}
                      />
                      <Bar dataKey="calls" name={ar ? "الطلبات" : "Calls"} fill="var(--chart-1)" radius={[6, 6, 0, 0]} maxBarSize={36} />
                      <Bar dataKey="blocked" name={ar ? "محظور/خطأ" : "Blocked"} fill="var(--chart-2)" radius={[6, 6, 0, 0]} maxBarSize={36} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-border bg-card shadow-none">
              <CardHeader>
                <CardTitle className="text-sm font-semibold">
                  {ar ? "توزيع المشتركين حسب الباقة" : "Subscribers by Plan"}
                </CardTitle>
                <CardDescription className="text-xs">
                  {ar ? "عدد الحسابات النشطة في كل باقة اشتراك." : "Active accounts assigned to each subscription plan."}
                </CardDescription>
              </CardHeader>
              <CardContent dir="ltr">
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview?.plan_distribution ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} stroke="var(--border)" />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} stroke="var(--border)" />
                      <RechartsTooltip
                        contentStyle={{
                          backgroundColor: "var(--card)",
                          borderColor: "var(--border)",
                          color: "var(--foreground)",
                          borderRadius: "8px",
                          fontSize: "12px",
                        }}
                      />
                      <Bar
                        dataKey="subscribers"
                        name={ar ? "المشتركون" : "Subscribers"}
                        fill="#10a37f"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={48}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Users & Roles */}
        <TabsContent value="users">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-0">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
                <div className="relative w-full max-w-sm">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={ar ? "بحث بالاسم أو البريد..." : "Search users..."}
                    className="ps-9"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {filteredUsers.length} {ar ? "مستخدم" : "users"}
                  </span>
                  <Button size="sm" onClick={() => setCreateUserOpen(true)}>
                    <UserPlus className="size-3.5" />
                    {ar ? "إنشاء مستخدم" : "Create User"}
                  </Button>
                </div>
              </div>
              <div className="divide-y divide-border md:hidden">
                {filteredUsers.map((u) => (
                  <div key={u.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{u.name}</p>
                        <p className="truncate text-xs text-muted-foreground" dir="ltr">
                          {u.email} · {u.devices_count} {ar ? "أجهزة" : "devices"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void updateUser(u.id, { is_active: !u.is_active })}
                        className={`shrink-0 text-xs font-medium underline-offset-4 hover:underline ${
                          u.is_active ? "text-[#10a37f]" : "text-destructive"
                        }`}
                      >
                        {u.is_active ? (ar ? "نشط" : "Active") : ar ? "معلق" : "Suspended"}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label={`Mobile role for ${u.email}`}
                        value={u.role}
                        onChange={(e) => void updateUser(u.id, { role: e.target.value })}
                        className="min-h-10 rounded-lg border border-input bg-background px-2.5 text-xs"
                      >
                        <option value="user">user</option>
                        <option value="auditor">auditor</option>
                        <option value="admin">admin</option>
                        <option value="super_admin">super_admin</option>
                      </select>
                      <select
                        aria-label={`Mobile plan for ${u.email}`}
                        value={u.plan_id ?? ""}
                        onChange={(e) => void updateUser(u.id, { plan_id: e.target.value })}
                        className="min-h-10 rounded-lg border border-input bg-background px-2.5 text-xs"
                      >
                        {plans.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الصلاحية" : "Role"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الباقة" : "Plan"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "الأجهزة" : "Devices"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Status"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-muted/40">
                        <td className="px-4 py-3">
                          <div className="font-medium">{u.name}</div>
                          <div className="text-xs text-muted-foreground" dir="ltr">{u.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Role for ${u.email}`}
                            value={u.role}
                            onChange={(e) => void updateUser(u.id, { role: e.target.value })}
                            className="rounded-md border border-input bg-background px-2 py-1 text-xs"
                          >
                            <option value="user">user</option>
                            <option value="auditor">auditor</option>
                            <option value="admin">admin</option>
                            <option value="super_admin">super_admin</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Plan for ${u.email}`}
                            value={u.plan_id ?? ""}
                            onChange={(e) => void updateUser(u.id, { plan_id: e.target.value })}
                            className="rounded-md border border-input bg-background px-2 py-1 text-xs"
                          >
                            {plans.map((p) => (
                              <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{u.devices_count}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void updateUser(u.id, { is_active: !u.is_active })}
                            className={`text-xs font-medium underline-offset-4 hover:underline ${
                              u.is_active ? "text-[#10a37f]" : "text-destructive"
                            }`}
                          >
                            {u.is_active ? (ar ? "نشط" : "Active") : ar ? "معلق" : "Suspended"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Plans */}
        <TabsContent value="plans" className="space-y-4">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-4">
              <form onSubmit={(e) => void handleCreatePlan(e)} className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor="emb-plan-name" className="text-xs">{ar ? "اسم الباقة" : "Plan name"}</Label>
                  <Input
                    id="emb-plan-name"
                    value={newPlanName}
                    onChange={(e) => setNewPlanName(e.target.value)}
                    placeholder="Scale"
                    className="w-40"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="emb-plan-price" className="text-xs">{ar ? "السعر ($)" : "Price ($)"}</Label>
                  <Input
                    id="emb-plan-price"
                    type="number"
                    min="0"
                    value={newPlanPrice}
                    onChange={(e) => setNewPlanPrice(e.target.value)}
                    className="w-28 tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="emb-plan-devices" className="text-xs">{ar ? "الأجهزة" : "Max devices"}</Label>
                  <Input
                    id="emb-plan-devices"
                    type="number"
                    min="1"
                    value={newPlanDevices}
                    onChange={(e) => setNewPlanDevices(e.target.value)}
                    className="w-28 tabular-nums"
                  />
                </div>
                <Button type="submit" size="sm">
                  <Plus className="size-3.5" />
                  {ar ? "إضافة باقة" : "Add plan"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-3">
            {plans.map((p) => (
              <Card key={p.id} className="rounded-2xl border-border bg-card shadow-none">
                <CardContent className="flex h-full flex-col justify-between p-5">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-semibold">{p.name}</h3>
                      <span className="font-mono text-lg font-semibold tabular-nums">
                        ${(p.monthly_price_cents / 100).toFixed(0)}/mo
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-muted-foreground" dir="auto">{p.description}</p>
                    <dl className="mt-4 space-y-1 text-xs text-muted-foreground">
                      <div className="flex justify-between">
                        <dt>{ar ? "الأجهزة" : "Devices"}</dt>
                        <dd className="font-mono tabular-nums text-foreground">{p.max_devices}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>{ar ? "البوابات" : "Gateways"}</dt>
                        <dd className="font-mono tabular-nums text-foreground">{p.max_gateways}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>{ar ? "الخوادم المتصلة" : "Upstreams"}</dt>
                        <dd className="font-mono tabular-nums text-foreground">{p.max_upstreams}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>{ar ? "استدعاءات/دقيقة" : "Calls/min"}</dt>
                        <dd className="font-mono tabular-nums text-foreground">{p.max_calls_per_min}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>{ar ? "المشتركون" : "Subscribers"}</dt>
                        <dd className="font-mono tabular-nums text-foreground">{p.active_subscribers}</dd>
                      </div>
                    </dl>
                  </div>
                  <div className="mt-4 border-t border-border pt-3 text-end">
                    <button
                      type="button"
                      onClick={() => void handleDeletePlan(p.id)}
                      className="inline-flex items-center gap-1 text-xs text-destructive hover:underline"
                    >
                      <Trash2 className="size-3.5" />
                      {ar ? "حذف" : "Delete"}
                    </button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* Marketplace */}
        <TabsContent value="marketplace" className="space-y-4">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-4">
              <form onSubmit={(e) => void handleCreateMarketplaceApp(e)} className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor="emb-mkt-name" className="text-xs">{ar ? "الاسم" : "Name"}</Label>
                  <Input
                    id="emb-mkt-name"
                    required
                    value={newAppName}
                    onChange={(e) => setNewAppName(e.target.value)}
                    placeholder="My MCP"
                    className="w-40"
                  />
                </div>
                <div className="min-w-[220px] flex-1 space-y-1">
                  <Label htmlFor="emb-mkt-url" className="text-xs">Endpoint URL</Label>
                  <Input
                    id="emb-mkt-url"
                    required
                    dir="ltr"
                    value={newAppUrl}
                    onChange={(e) => setNewAppUrl(e.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                  />
                </div>
                <select
                  aria-label="App type"
                  value={newAppType}
                  onChange={(e) => setNewAppType(e.target.value as "mcp" | "openapi")}
                  className="h-9 rounded-md border border-input bg-background px-3 text-xs"
                >
                  <option value="mcp">MCP</option>
                  <option value="openapi">OpenAPI</option>
                </select>
                <select
                  aria-label="Auth type"
                  value={newAppAuth}
                  onChange={(e) => setNewAppAuth(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-xs"
                >
                  <option value="api_key">api_key</option>
                  <option value="bearer">bearer</option>
                  <option value="basic">basic</option>
                  <option value="custom_headers">custom_headers</option>
                  <option value="oauth2">oauth2</option>
                </select>
                <Button type="submit" size="sm">
                  <Plus className="size-3.5" />
                  {ar ? "نشر" : "Publish"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-0">
              <div className="divide-y divide-border md:hidden">
                {marketplace.map((app) => (
                  <div key={app.id} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{app.name}</p>
                        <p className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                          {app.app_type.toUpperCase()} · {app.auth_type} · {app.downloads_count} {ar ? "تثبيت" : "installs"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteApp(app.id)}
                        aria-label={`Delete ${app.name}`}
                        className="p-2 text-destructive"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleVerified(app)}
                      className="text-xs font-medium underline-offset-4 hover:underline"
                    >
                      {app.verified ? (ar ? "موثق" : "Verified") : ar ? "غير موثق" : "Unverified"}
                    </button>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "التطبيق" : "App"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "النوع · المصادقة" : "Type · Auth"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "التثبيتات" : "Installs"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "التوثيق" : "Verified"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {marketplace.map((app) => (
                      <tr key={app.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium">{app.name}</div>
                          <div className="max-w-xs truncate font-mono text-xs text-muted-foreground" dir="ltr">
                            {app.endpoint_url}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {app.app_type.toUpperCase()} · {app.auth_type}
                        </td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{app.downloads_count}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void handleToggleVerified(app)}
                            className="text-xs font-medium underline-offset-4 hover:underline"
                          >
                            {app.verified ? (ar ? "موثق" : "Verified") : ar ? "غير موثق" : "Unverified"}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-end">
                          <button
                            type="button"
                            onClick={() => void handleDeleteApp(app.id)}
                            aria-label={`Delete ${app.name}`}
                            className="text-destructive hover:underline"
                          >
                            <Trash2 className="inline size-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* OAuth Providers */}
        <TabsContent value="oauth" className="space-y-4">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-medium text-muted-foreground">
                  {ar
                    ? "رابط العودة الرسمي (Redirect URI) — أضفه في إعدادات OAuth App لكل مزود:"
                    : "Platform Redirect / Callback URI — register this URL in each provider's OAuth / GitHub App:"}
                </p>
                <code
                  dir="ltr"
                  className="block truncate rounded-md border border-border bg-muted/40 px-3 py-1.5 font-mono text-xs"
                >
                  {oauthProviders[0]?.callback_url ?? "/api/v1/marketplace/oauth/callback"}
                </code>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void handleCopyCallback(
                    oauthProviders[0]?.callback_url ?? `${window.location.origin}/api/v1/marketplace/oauth/callback`,
                  )
                }
              >
                {copiedCallback ? <Check className="size-3.5 text-[#10a37f]" /> : <Copy className="size-3.5" />}
                {copiedCallback ? (ar ? "تم النسخ" : "Copied") : ar ? "نسخ الرابط" : "Copy URL"}
              </Button>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-0">
              <div className="divide-y divide-border md:hidden">
                {oauthProviders.map((p) => (
                  <div key={p.id} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{p.app_name}</p>
                        <p className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                          {p.provider_kind} · {p.source}
                        </p>
                      </div>
                      <span
                        className={
                          p.configured && p.enabled
                            ? "text-xs font-medium text-[#10a37f]"
                            : "text-xs font-medium text-amber-600 dark:text-amber-400"
                        }
                      >
                        {p.configured
                          ? p.enabled
                            ? ar
                              ? "جاهز"
                              : "Ready"
                            : ar
                              ? "معطّل"
                              : "Disabled"
                          : ar
                            ? "غير مهيأ"
                            : "Unconfigured"}
                      </span>
                    </div>
                    <div className="flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => openProviderEditor(p)}
                        className="text-xs font-medium underline-offset-4 hover:underline"
                      >
                        {ar ? "إعداد" : "Configure"}
                      </button>
                      {p.has_client_secret && (
                        <button
                          type="button"
                          onClick={() => void handleResetSecret(p.app_id)}
                          className="text-xs text-destructive hover:underline"
                        >
                          {ar ? "مسح السر" : "Reset secret"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "المزود" : "Provider"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الحالة · المصدر" : "Status · Source"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "النطاقات" : "Scopes"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "النشطة" : "Active"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {oauthProviders.map((p) => (
                      <tr key={p.id} className="hover:bg-muted/40">
                        <td className="px-4 py-3">
                          <div className="font-medium">{p.app_name}</div>
                          <div className="text-xs text-muted-foreground" dir="ltr">
                            {p.provider_kind} · PKCE {p.use_pkce ? "on" : "off"}
                            {p.env_prefix ? ` · ${p.env_prefix}_CLIENT_ID` : ""}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span
                            className={
                              p.configured && p.enabled
                                ? "font-medium text-[#10a37f]"
                                : "font-medium text-amber-600 dark:text-amber-400"
                            }
                          >
                            {p.configured
                              ? p.enabled
                                ? ar
                                  ? "جاهز"
                                  : "Ready"
                                : ar
                                  ? "معطّل"
                                  : "Disabled"
                              : ar
                                ? "غير مهيأ"
                                : "Unconfigured"}
                          </span>
                          <span className="text-muted-foreground"> · {p.source}</span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-muted-foreground" dir="ltr">
                          {p.default_scopes.join(" ") || "—"}
                        </td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{p.active_connections}</td>
                        <td className="px-4 py-3 text-end">
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => openProviderEditor(p)}
                              className="text-xs font-medium underline-offset-4 hover:underline"
                            >
                              {ar ? "إعداد" : "Configure"}
                            </button>
                            {p.has_client_secret && (
                              <button
                                type="button"
                                onClick={() => void handleResetSecret(p.app_id)}
                                className="text-xs text-destructive hover:underline"
                              >
                                {ar ? "مسح السر" : "Reset secret"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Connected Accounts (Force Disconnect) */}
        <TabsContent value="connections">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-0">
              <div className="divide-y divide-border md:hidden">
                {connections.length === 0 ? (
                  <p className="px-4 py-10 text-center text-xs text-muted-foreground">
                    {ar ? "لا توجد حسابات OAuth مرتبطة بعد." : "No OAuth accounts connected yet."}
                  </p>
                ) : (
                  connections.map((c) => (
                    <div key={c.id} className="space-y-2 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">
                            {c.app_name} · {c.external_account_label}
                          </p>
                          <p className="truncate text-xs text-muted-foreground" dir="ltr">
                            {c.user_email}
                          </p>
                        </div>
                        <span
                          className={
                            c.status === "active"
                              ? "text-xs font-medium text-[#10a37f]"
                              : "text-xs font-medium text-amber-600 dark:text-amber-400"
                          }
                        >
                          {c.status}
                        </span>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => void handleForceDisconnect(c.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-destructive hover:underline"
                        >
                          <Unlink className="size-3.5" />
                          {ar ? "فرض الفصل" : "Force Disconnect"}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "التطبيق · الحساب" : "App · Account"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Status"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "النطاقات" : "Scopes"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {connections.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-xs text-muted-foreground">
                          {ar ? "لا توجد حسابات OAuth مرتبطة بعد." : "No OAuth accounts connected yet."}
                        </td>
                      </tr>
                    ) : (
                      connections.map((c) => (
                        <tr key={c.id} className="hover:bg-muted/40">
                          <td className="px-4 py-3">
                            <div className="font-medium">{c.user_name || "—"}</div>
                            <div className="text-xs text-muted-foreground" dir="ltr">{c.user_email}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium">{c.app_name}</div>
                            <div className="text-xs text-muted-foreground" dir="ltr">{c.external_account_label}</div>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span
                              className={
                                c.status === "active"
                                  ? "font-medium text-[#10a37f]"
                                  : "font-medium text-amber-600 dark:text-amber-400"
                              }
                            >
                              {c.status}
                            </span>
                            {c.last_error && (
                              <p className="mt-0.5 max-w-xs truncate text-[11px] text-destructive" dir="ltr">
                                {c.last_error}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-muted-foreground" dir="ltr">
                            {c.scopes.join(" ") || "—"}
                          </td>
                          <td className="px-4 py-3 text-end">
                            <button
                              type="button"
                              onClick={() => void handleForceDisconnect(c.id)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-destructive hover:underline"
                            >
                              <Unlink className="size-3.5" />
                              {ar ? "فرض الفصل" : "Force Disconnect"}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Gateways */}
        <TabsContent value="gateways" className="space-y-4">
          <Card className="overflow-hidden rounded-2xl border-border bg-card shadow-none">
            <CardHeader className="flex flex-col gap-3 border-b border-border pb-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <CardTitle className="text-sm font-semibold">
                  {ar ? "قواطع دائرة الخوادم المتصلة" : "Upstream Circuit Breakers"}
                </CardTitle>
                <CardDescription className="text-xs tabular-nums">
                  {(() => {
                    const openCount = gatewayUpstreams.filter((u) => u.circuit_state === "open").length;
                    return openCount > 0
                      ? ar
                        ? `${openCount} قاطع مفتوح يحتاج مراجعة`
                        : `${openCount} open circuit(s) requiring triage`
                      : ar
                        ? "جميع قواطع الدائرة مغلقة وسليمة"
                        : "All upstream circuits are closed and healthy";
                  })()}
                </CardDescription>
              </div>
              <div className="inline-flex shrink-0 rounded-lg border border-border bg-muted/40 p-0.5 self-start sm:self-auto">
                <Button
                  type="button"
                  size="sm"
                  variant={circuitFilter === "open" ? "default" : "ghost"}
                  className="min-h-9 px-3 text-xs sm:min-h-7"
                  onClick={() => setCircuitFilter("open")}
                >
                  {ar
                    ? `مفتوحة (${gatewayUpstreams.filter((u) => u.circuit_state === "open").length})`
                    : `Tripped (${gatewayUpstreams.filter((u) => u.circuit_state === "open").length})`}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={circuitFilter === "all" ? "default" : "ghost"}
                  className="min-h-9 px-3 text-xs sm:min-h-7"
                  onClick={() => setCircuitFilter("all")}
                >
                  {ar ? `الكل (${gatewayUpstreams.length})` : `All (${gatewayUpstreams.length})`}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {(() => {
                const rows = gatewayUpstreams.filter((u) =>
                  circuitFilter === "open" ? u.circuit_state === "open" : true,
                );
                if (rows.length === 0) {
                  return (
                    <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                      {circuitFilter === "open"
                        ? ar
                          ? "لا توجد قواطع دائرة مفتوحة حالياً."
                          : "No tripped circuit breakers right now."
                        : ar
                          ? "لا توجد خوادم متصلة بعد."
                          : "No upstream servers yet."}
                    </p>
                  );
                }
                return (
                  <>
                    <div className="divide-y divide-border md:hidden">
                      {rows.map((u) => {
                        const isOpen = u.circuit_state === "open";
                        const canReset = isOpen || u.consecutive_failures > 0;
                        return (
                          <div key={u.id} className="space-y-2 p-4">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate font-medium text-foreground">{u.name}</p>
                                <p className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                                  {u.slug} · {u.owner_email}
                                </p>
                              </div>
                              <span
                                className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${
                                  isOpen
                                    ? "text-destructive"
                                    : u.consecutive_failures > 0
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-[#10a37f]"
                                }`}
                              >
                                <span
                                  className={`size-2 rounded-full ${
                                    isOpen ? "bg-destructive" : u.consecutive_failures > 0 ? "bg-amber-500" : "bg-[#10a37f]"
                                  }`}
                                />
                                {isOpen ? (ar ? "مفتوح" : "Tripped") : u.consecutive_failures > 0 ? (ar ? "متدهور" : "Degraded") : ar ? "سليم" : "Healthy"}
                              </span>
                            </div>
                            <p className="font-mono text-xs text-muted-foreground tabular-nums" dir="ltr">
                              Failures: {u.consecutive_failures}/{u.circuit_breaker_threshold}
                            </p>
                            {canReset && (
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                className="min-h-10 w-full text-xs"
                                onClick={() => setPendingResetUpstream(u)}
                              >
                                <RotateCcw className="size-3.5" data-icon="inline-start" />
                                {ar ? "إعادة ضبط القاطع" : "Reset circuit"}
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full text-start text-sm">
                        <thead className="border-b border-border text-xs text-muted-foreground">
                          <tr>
                            <th className="px-4 py-3 text-start">{ar ? "الخادم" : "Upstream"}</th>
                            <th className="px-4 py-3 text-start">{ar ? "المالك" : "Owner"}</th>
                            <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Circuit"}</th>
                            <th className="px-4 py-3 text-end">{ar ? "الإخفاقات" : "Failures"}</th>
                            <th className="px-4 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {rows.map((u) => {
                            const isOpen = u.circuit_state === "open";
                            const canReset = isOpen || u.consecutive_failures > 0;
                            return (
                              <tr key={u.id}>
                                <td className="px-4 py-3">
                                  <div className="font-medium">{u.name}</div>
                                  <div className="font-mono text-xs text-muted-foreground" dir="ltr">
                                    {u.slug} · {u.transport}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-xs" dir="ltr">{u.owner_email}</td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                      isOpen
                                        ? "text-destructive"
                                        : u.consecutive_failures > 0
                                          ? "text-amber-600 dark:text-amber-400"
                                          : "text-[#10a37f]"
                                    }`}
                                  >
                                    <span
                                      className={`size-2 rounded-full ${
                                        isOpen ? "bg-destructive" : u.consecutive_failures > 0 ? "bg-amber-500" : "bg-[#10a37f]"
                                      }`}
                                    />
                                    {isOpen ? (ar ? "مفتوح" : "Tripped") : u.consecutive_failures > 0 ? (ar ? "متدهور" : "Degraded") : ar ? "سليم" : "Healthy"}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-end font-mono text-xs tabular-nums" dir="ltr">
                                  {u.consecutive_failures}/{u.circuit_breaker_threshold}
                                </td>
                                <td className="px-4 py-3 text-end">
                                  {canReset ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="destructive"
                                      className="h-8 text-xs"
                                      onClick={() => setPendingResetUpstream(u)}
                                    >
                                      <RotateCcw className="size-3.5" data-icon="inline-start" />
                                      {ar ? "إعادة ضبط القاطع" : "Reset circuit"}
                                    </Button>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })()}
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-0">
              <div className="divide-y divide-border md:hidden">
                {gateways.map((g) => (
                  <div key={g.id} className="space-y-1 p-4">
                    <p className="font-medium text-foreground">{g.name}</p>
                    <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                      {g.slug === "default" ? "/mcp" : `/mcp/g/${g.slug}`} · {g.owner_email}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {g.default_policy} · {g.rate_limit_per_min}/min ·{" "}
                      {g.firewall_enabled ? (ar ? "جدار الحماية مفعّل" : "Firewall enabled") : ar ? "معطّل" : "Firewall off"}
                    </p>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "البوابة" : "Gateway"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "المالك" : "Owner"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "السياسة" : "Policy"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "الحد/دقيقة" : "Rate/min"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الجدار الناري" : "Firewall"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {gateways.map((g) => (
                      <tr key={g.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium">{g.name}</div>
                          <div className="font-mono text-xs text-muted-foreground" dir="ltr">
                            {g.slug === "default" ? "/mcp" : `/mcp/g/${g.slug}`}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs" dir="ltr">{g.owner_email}</td>
                        <td className="px-4 py-3 text-xs">{g.default_policy}</td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{g.rate_limit_per_min}</td>
                        <td className="px-4 py-3 text-xs">{g.firewall_enabled ? (ar ? "مفعّل" : "Enabled") : ar ? "معطّل" : "Off"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Audit */}
        <TabsContent value="audit">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-0">
              <div className="divide-y divide-border md:hidden">
                {audit.length === 0 ? (
                  <p className="px-4 py-10 text-center text-xs text-muted-foreground">
                    {ar ? "لا توجد أحداث تدقيق بعد." : "No audit events recorded yet."}
                  </p>
                ) : (
                  audit.map((ev) => (
                    <div key={ev.id} className="space-y-1 p-4">
                      <p className="font-mono text-xs font-medium text-foreground" dir="ltr">{ev.action}</p>
                      <p className="truncate text-xs text-muted-foreground" dir="ltr">
                        {ev.user_email} · {ev.resource_type}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground" dir="ltr">
                        {new Date(ev.created_at).toLocaleString()}
                      </p>
                    </div>
                  ))
                )}
              </div>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "الإجراء" : "Action"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "المورد" : "Resource"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "الوقت" : "Time"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {audit.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-10 text-center text-xs text-muted-foreground">
                          {ar ? "لا توجد أحداث تدقيق بعد." : "No audit events recorded yet."}
                        </td>
                      </tr>
                    ) : (
                      audit.map((ev) => (
                        <tr key={ev.id}>
                          <td className="px-4 py-2.5 font-mono text-xs" dir="ltr">{ev.action}</td>
                          <td className="px-4 py-2.5 text-xs" dir="ltr">{ev.user_email}</td>
                          <td className="px-4 py-2.5 text-xs text-muted-foreground">{ev.resource_type}</td>
                          <td className="px-4 py-2.5 text-end font-mono text-xs tabular-nums text-muted-foreground" dir="ltr">
                            {new Date(ev.created_at).toLocaleString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Create User Modal */}
      {createUserOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-user-title"
        >
          <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
              <h2 id="create-user-title" className="text-base font-semibold">
                {ar ? "إنشاء مستخدم جديد" : "Create New User"}
              </h2>
              <button
                type="button"
                onClick={() => setCreateUserOpen(false)}
                aria-label={ar ? "إغلاق" : "Close"}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateUser(e)} className="mt-4 space-y-3.5">
              <div className="space-y-1">
                <Label htmlFor="cu-name" className="text-xs">{ar ? "الاسم" : "Full name"}</Label>
                <Input id="cu-name" required value={uName} onChange={(e) => setUName(e.target.value)} placeholder="Sara Ali" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cu-email" className="text-xs">{ar ? "البريد الإلكتروني" : "Email"}</Label>
                <Input id="cu-email" type="email" dir="ltr" required value={uEmail} onChange={(e) => setUEmail(e.target.value)} placeholder="sara@example.com" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cu-password" className="text-xs">
                  {ar ? "كلمة المرور (10 أحرف على الأقل)" : "Password (min 10 chars)"}
                </Label>
                <Input id="cu-password" type="password" dir="ltr" minLength={10} required value={uPassword} onChange={(e) => setUPassword(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="cu-role" className="text-xs">{ar ? "الصلاحية" : "Role"}</Label>
                  <select
                    id="cu-role"
                    value={uRole}
                    onChange={(e) => setURole(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="user">user</option>
                    <option value="auditor">auditor</option>
                    <option value="admin">admin</option>
                    <option value="super_admin">super_admin</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cu-plan" className="text-xs">{ar ? "الباقة" : "Plan"}</Label>
                  <select
                    id="cu-plan"
                    value={uPlanId}
                    onChange={(e) => setUPlanId(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <Button type="button" variant="outline" size="sm" onClick={() => setCreateUserOpen(false)}>
                  {ar ? "إلغاء" : "Cancel"}
                </Button>
                <Button type="submit" size="sm" disabled={creatingUser}>
                  {creatingUser ? (ar ? "جارٍ الإنشاء..." : "Creating...") : ar ? "إنشاء" : "Create User"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* OAuth Provider Editor Modal */}
      {editingProvider && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="emb-oauth-title"
        >
          <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
              <div>
                <h2 id="emb-oauth-title" className="text-base font-semibold">
                  {ar ? `إعداد مزود OAuth — ${editingProvider.app_name}` : `Configure OAuth — ${editingProvider.app_name}`}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {ar
                    ? "يُشفّر Client Secret قبل التخزين ولا يُعاد أبداً للمتصفح."
                    : "Client secrets are encrypted at rest and never returned to the browser."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingProvider(null)}
                aria-label={ar ? "إغلاق" : "Close"}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveProvider(e)} className="mt-4 space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="eo-kind" className="text-xs">{ar ? "النوع" : "Provider kind"}</Label>
                  <select
                    id="eo-kind"
                    value={pKind}
                    onChange={(e) => setPKind(e.target.value as "oauth2" | "github_app" | "oauth2_pkce")}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="oauth2">oauth2</option>
                    <option value="github_app">github_app</option>
                    <option value="oauth2_pkce">oauth2_pkce</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="eo-env" className="text-xs">{ar ? "بادئة البيئة" : "Env var prefix"}</Label>
                  <Input id="eo-env" dir="ltr" value={pEnvPrefix} onChange={(e) => setPEnvPrefix(e.target.value)} className="font-mono text-xs" />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="eo-cid" className="text-xs">Client ID</Label>
                  <Input id="eo-cid" dir="ltr" value={pClientId} onChange={(e) => setPClientId(e.target.value)} className="font-mono text-xs" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="eo-sec" className="text-xs">
                    {editingProvider.has_client_secret
                      ? ar
                        ? "Client Secret (محفوظ)"
                        : "Client Secret (saved — blank keeps)"
                      : "Client Secret"}
                  </Label>
                  <Input
                    id="eo-sec"
                    type="password"
                    dir="ltr"
                    autoComplete="new-password"
                    value={pClientSecret}
                    onChange={(e) => setPClientSecret(e.target.value)}
                    placeholder={editingProvider.has_client_secret ? "••••••••" : ""}
                    className="font-mono text-xs"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="eo-auth" className="text-xs">Authorize URL</Label>
                  <Input id="eo-auth" required dir="ltr" value={pAuthorizeUrl} onChange={(e) => setPAuthorizeUrl(e.target.value)} className="font-mono text-xs" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="eo-token" className="text-xs">Token URL</Label>
                  <Input id="eo-token" required dir="ltr" value={pTokenUrl} onChange={(e) => setPTokenUrl(e.target.value)} className="font-mono text-xs" />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="eo-user" className="text-xs">Userinfo URL</Label>
                  <Input id="eo-user" dir="ltr" value={pUserinfoUrl} onChange={(e) => setPUserinfoUrl(e.target.value)} className="font-mono text-xs" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="eo-rev" className="text-xs">Revoke URL</Label>
                  <Input id="eo-rev" dir="ltr" value={pRevokeUrl} onChange={(e) => setPRevokeUrl(e.target.value)} className="font-mono text-xs" />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="eo-scopes" className="text-xs">Default scopes</Label>
                <Input id="eo-scopes" dir="ltr" value={pScopes} onChange={(e) => setPScopes(e.target.value)} className="font-mono text-xs" />
              </div>
              <div className="flex flex-wrap gap-6 text-xs">
                <label className="inline-flex items-center gap-2">
                  <Checkbox checked={pUsePkce} onCheckedChange={(c) => setPUsePkce(Boolean(c))} />
                  <span>{ar ? "تفعيل PKCE (S256)" : "Require PKCE (S256)"}</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <Checkbox checked={pEnabled} onCheckedChange={(c) => setPEnabled(Boolean(c))} />
                  <span>{ar ? "مفعّل للمستخدمين" : "Enabled for users"}</span>
                </label>
              </div>
              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditingProvider(null)}>
                  {ar ? "إلغاء" : "Cancel"}
                </Button>
                <Button type="submit" size="sm" disabled={savingProvider}>
                  {savingProvider ? (ar ? "جارٍ الحفظ..." : "Saving...") : ar ? "حفظ" : "Save provider"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionDialog
        open={pendingResetUpstream !== null}
        onOpenChange={(open) => {
          if (!open && !resettingCircuit) setPendingResetUpstream(null);
        }}
        title={ar ? "إعادة ضبط قاطع الدائرة؟" : "Reset circuit breaker state?"}
        description={
          pendingResetUpstream
            ? ar
              ? `سيتم مسح عداد الإخفاقات (${pendingResetUpstream.consecutive_failures}/${pendingResetUpstream.circuit_breaker_threshold}) وإعادة فتح حركة المرور فوراً نحو الخادم "${pendingResetUpstream.name}".`
              : `This clears consecutive failure counts (${pendingResetUpstream.consecutive_failures}/${pendingResetUpstream.circuit_breaker_threshold}) and immediately resumes routing traffic to "${pendingResetUpstream.name}".`
            : ""
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={
          resettingCircuit
            ? ar
              ? "جارٍ إعادة الضبط…"
              : "Resetting…"
            : ar
              ? "إعادة ضبط القاطع"
              : "Reset circuit"
        }
        busy={resettingCircuit}
        onConfirm={() => {
          if (!pendingResetUpstream) return;
          setResettingCircuit(true);
          void (async () => {
            try {
              const res = await fetch(
                `/api/v1/admin/gateways/upstreams/${pendingResetUpstream.id}/reset-circuit`,
                { method: "POST" },
              );
              const data = (await res.json().catch(() => ({}))) as { message?: string };
              if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
              toast.success(
                ar
                  ? `تمت إعادة ضبط قاطع الدائرة للخادم ${pendingResetUpstream.name}`
                  : `Circuit breaker reset for ${pendingResetUpstream.name}`,
              );
              setPendingResetUpstream(null);
              await loadAll();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Reset failed");
            } finally {
              setResettingCircuit(false);
            }
          })();
        }}
      />
    </div>
  );
}
