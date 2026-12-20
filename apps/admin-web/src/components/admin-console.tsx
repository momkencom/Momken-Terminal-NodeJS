"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Check,
  Copy,
  CreditCard,
  Globe,
  Globe2,
  KeyRound,
  Link2,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Store,
  Sun,
  Trash2,
  Unlink,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { adminCopy } from "@/lib/admin-i18n";
import type {
  AdminAuditRow,
  AdminGatewayRow,
  AdminLocale,
  AdminMarketplaceRow,
  AdminOAuthConnectionRow,
  AdminOAuthProviderRow,
  AdminOverview,
  AdminPlanRow,
  AdminTab,
  AdminUserRow,
  AdminUserSession,
} from "@/lib/admin-types";
import { AdminLogin } from "./admin-login";

export function AdminConsole() {
  const [locale, setLocale] = useState<AdminLocale>("ar");
  const [dark, setDark] = useState(true);
  const [session, setSession] = useState<AdminUserSession | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  const [search, setSearch] = useState("");
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [plans, setPlans] = useState<AdminPlanRow[]>([]);
  const [marketplace, setMarketplace] = useState<AdminMarketplaceRow[]>([]);
  const [gateways, setGateways] = useState<AdminGatewayRow[]>([]);
  const [audit, setAudit] = useState<AdminAuditRow[]>([]);
  const [oauthProviders, setOauthProviders] = useState<AdminOAuthProviderRow[]>([]);
  const [connections, setConnections] = useState<AdminOAuthConnectionRow[]>([]);
  const [copiedCallback, setCopiedCallback] = useState(false);

  // Create User modal state
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState("user");
  const [newUserPlanId, setNewUserPlanId] = useState("plan_free");
  const [creatingUser, setCreatingUser] = useState(false);

  // OAuth Provider edit modal state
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

  // New plan form
  const [newPlanName, setNewPlanName] = useState("");
  const [newPlanPrice, setNewPlanPrice] = useState("49");
  const [newPlanDevices, setNewPlanDevices] = useState("10");

  // New marketplace app form
  const [newAppName, setNewAppName] = useState("");
  const [newAppUrl, setNewAppUrl] = useState("");
  const [newAppType, setNewAppType] = useState<"mcp" | "openapi">("mcp");
  const [newAppAuth, setNewAppAuth] = useState("api_key");

  const t = adminCopy[locale];
  const ar = locale === "ar";

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = ar ? "rtl" : "ltr";
    root.classList.toggle("dark", dark);
  }, [locale, ar, dark]);

  useEffect(() => {
    fetch("/api/v1/auth/me", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json();
        return { id: data.id, name: data.name, email: data.email, role: data.role } as AdminUserSession;
      })
      .then((user) => setSession(user))
      .catch(() => setSession(null))
      .finally(() => setAuthChecked(true));
  }, []);

  const loadAll = useCallback(async () => {
    if (!session) return;
    setLoadingData(true);
    setError(null);
    try {
      const [ovRes, uRes, pRes, mRes, gRes, aRes, oRes, cRes] = await Promise.all([
        fetch("/api/v1/admin/overview", { cache: "no-store" }),
        fetch("/api/v1/admin/users", { cache: "no-store" }),
        fetch("/api/v1/admin/plans", { cache: "no-store" }),
        fetch("/api/v1/admin/marketplace", { cache: "no-store" }),
        fetch("/api/v1/admin/gateways", { cache: "no-store" }),
        fetch("/api/v1/admin/audit", { cache: "no-store" }),
        fetch("/api/v1/admin/oauth-providers", { cache: "no-store" }),
        fetch("/api/v1/admin/oauth-connections", { cache: "no-store" }),
      ]);
      if (ovRes.status === 403) {
        setError(t.forbiddenDesc);
        return;
      }
      if (!ovRes.ok) {
        throw new Error(`HTTP ${ovRes.status}`);
      }
      setOverview(await ovRes.json());
      setUsers(uRes.ok ? await uRes.json() : []);
      setPlans(pRes.ok ? await pRes.json() : []);
      setMarketplace(mRes.ok ? await mRes.json() : []);
      setGateways(gRes.ok ? await gRes.json() : []);
      setAudit(aRes.ok ? await aRes.json() : []);
      setOauthProviders(oRes.ok ? await oRes.json() : []);
      setConnections(cRes.ok ? await cRes.json() : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errorBanner);
    } finally {
      setLoadingData(false);
    }
  }, [session, t.errorBanner, t.forbiddenDesc]);

  useEffect(() => {
    if (session && (session.role === "admin" || session.role === "super_admin")) {
      loadAll();
    }
  }, [session, loadAll]);

  function flashStatus(msg: string) {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3000);
  }

  async function updateUser(userId: string, patch: Record<string, unknown>) {
    const res = await fetch(`/api/v1/admin/users/${userId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err?.message || `HTTP ${res.status}`);
      return;
    }
    flashStatus(ar ? "تم تحديث المستخدم" : "User updated");
    await loadAll();
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newUserName.trim(),
          email: newUserEmail.trim(),
          password: newUserPassword,
          role: newUserRole,
          plan_id: newUserPlanId,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setError(err?.message || `HTTP ${res.status}`);
        return;
      }
      setCreateUserOpen(false);
      setNewUserName("");
      setNewUserEmail("");
      setNewUserPassword("");
      setNewUserRole("user");
      setNewUserPlanId("plan_free");
      flashStatus(ar ? "تم إنشاء المستخدم" : "User created");
      await loadAll();
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleForceDisconnectConnection(connectionId: string) {
    const res = await fetch(`/api/v1/admin/oauth-connections/${connectionId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err?.message || `HTTP ${res.status}`);
      return;
    }
    flashStatus(ar ? "تم فرض فصل الحساب وإلغاء الرموز" : "Account force-disconnected");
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
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err?.message || `HTTP ${res.status}`);
      return;
    }
    setNewPlanName("");
    flashStatus(ar ? "تم إنشاء الباقة" : "Plan created");
    await loadAll();
  }

  async function handleDeletePlan(planId: string) {
    const res = await fetch(`/api/v1/admin/plans/${planId}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err?.message || `HTTP ${res.status}`);
      return;
    }
    flashStatus(ar ? "تم حذف الباقة" : "Plan deleted");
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
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err?.message || `HTTP ${res.status}`);
      return;
    }
    setNewAppName("");
    setNewAppUrl("");
    flashStatus(ar ? "تم نشر التطبيق في المتجر" : "Marketplace app published");
    await loadAll();
  }

  async function toggleAppVerified(app: AdminMarketplaceRow) {
    const res = await fetch(`/api/v1/admin/marketplace/${app.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verified: !app.verified }),
    });
    if (!res.ok) {
      setError(`HTTP ${res.status}`);
      return;
    }
    await loadAll();
  }

  async function deleteMarketplaceApp(appId: string) {
    const res = await fetch(`/api/v1/admin/marketplace/${appId}`, { method: "DELETE" });
    if (!res.ok) {
      setError(`HTTP ${res.status}`);
      return;
    }
    flashStatus(ar ? "تم حذف التطبيق" : "App deleted");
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
    setError(null);
  }

  async function handleSaveOAuthProvider(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProvider) return;
    setSavingProvider(true);
    setError(null);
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
      if (pClientSecret.trim()) {
        payload.client_secret = pClientSecret.trim();
      }
      const res = await fetch(`/api/v1/admin/oauth-providers/${editingProvider.app_id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setError(err?.message || `HTTP ${res.status}`);
        return;
      }
      setEditingProvider(null);
      setPClientSecret("");
      flashStatus(ar ? "تم حفظ إعدادات مزود OAuth" : "OAuth provider updated");
      await loadAll();
    } finally {
      setSavingProvider(false);
    }
  }

  async function handleResetProviderSecret(appId: string) {
    const res = await fetch(`/api/v1/admin/oauth-providers/${appId}/reset-secret`, {
      method: "POST",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err?.message || `HTTP ${res.status}`);
      return;
    }
    flashStatus(ar ? "تم مسح السر المخزن" : "Stored client secret cleared");
    if (editingProvider?.app_id === appId) {
      setEditingProvider(null);
    }
    await loadAll();
  }

  async function handleCopyCallback(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCallback(true);
      setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      // clipboard unavailable
    }
  }

  async function handleSignOut() {
    await fetch("/api/v1/auth/logout", { method: "POST" });
    setSession(null);
  }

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

  if (!authChecked) {
    return (
      <div className="grid min-h-screen place-items-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        {t.loading}
      </div>
    );
  }

  if (!session) {
    return (
      <AdminLogin
        locale={locale}
        dark={dark}
        onToggleLocale={() => setLocale((l) => (l === "ar" ? "en" : "ar"))}
        onToggleTheme={() => setDark((d) => !d)}
        onSuccess={(user) => setSession(user)}
      />
    );
  }

  if (session.role !== "admin" && session.role !== "super_admin") {
    return (
      <div dir={ar ? "rtl" : "ltr"} className="grid min-h-screen place-items-center bg-slate-50 p-6 dark:bg-slate-950">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{t.forbidden}</h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t.forbiddenDesc}</p>
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-6 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white dark:bg-slate-100 dark:text-slate-900"
          >
            {t.signOut}
          </button>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminTab; icon: typeof Users }> = [
    { id: "overview", icon: Activity },
    { id: "users", icon: Users },
    { id: "plans", icon: CreditCard },
    { id: "marketplace", icon: Store },
    { id: "oauth", icon: KeyRound },
    { id: "connections", icon: Link2 },
    { id: "gateways", icon: Globe },
    { id: "audit", icon: ShieldAlert },
  ];

  return (
    <div dir={ar ? "rtl" : "ltr"} className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 border-b border-slate-200 bg-white px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <span className="whitespace-nowrap text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.brand}
        </span>
        <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 lg:flex dark:text-slate-400">
          {navItems.slice(0, 5).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-slate-100 ${
                activeTab === item.id ? "text-slate-900 underline underline-offset-8 dark:text-slate-100" : ""
              }`}
            >
              {t.tabs[item.id]}
            </button>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setLocale((l) => (l === "ar" ? "en" : "ar"))}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-800 dark:hover:bg-slate-800"
          >
            <Globe2 className="size-3.5" />
            {t.langToggle}
          </button>
          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            aria-label={t.themeToggle}
            className="inline-flex size-8 items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-100 dark:border-slate-800 dark:hover:bg-slate-800"
          >
            {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            aria-label={t.signOut}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <LogOut className="size-3.5" />
            {t.signOut}
          </button>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1440px]">
        {/* Sidebar */}
        <aside className="hidden w-64 shrink-0 border-e border-slate-200 bg-white p-4 md:block dark:border-slate-800 dark:bg-slate-900/60">
          <div className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    activeTab === item.id
                      ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                      : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70"
                  }`}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="truncate">{t.tabs[item.id]}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-8 border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <p className="font-medium text-slate-900 dark:text-slate-200">{session.name}</p>
            <p className="truncate">{session.email}</p>
            <p className="mt-1">{session.role}</p>
          </div>
        </aside>

        {/* Main Content */}
        <main className="min-w-0 flex-1 space-y-6 p-6 lg:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">{t.tabs[activeTab]}</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">{t.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={loadAll}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`size-3.5 ${loadingData ? "animate-spin" : ""}`} />
              {t.refresh}
            </button>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}
          {statusMessage && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              {statusMessage}
            </div>
          )}

          {/* Overview */}
          {activeTab === "overview" && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { label: ar ? "إجمالي المستخدمين" : "Total users", value: overview?.users_total ?? 0 },
                  { label: ar ? "الإيراد الشهري التقديري" : "Estimated MRR", value: `$${((overview?.estimated_mrr_cents ?? 0) / 100).toFixed(0)}` },
                  { label: ar ? "تطبيقات المتجر" : "Marketplace apps", value: overview?.marketplace_apps_total ?? 0 },
                  {
                    label: ar ? "مزودو OAuth المهيؤون" : "OAuth providers ready",
                    value: `${overview?.oauth_providers_configured ?? 0}/${overview?.oauth_providers_total ?? 0}`,
                  },
                  { label: ar ? "حسابات مرتبطة نشطة" : "Active connections", value: overview?.connections_active ?? 0 },
                  { label: ar ? "استدعاءات البوابة (24س)" : "Gateway calls (24h)", value: overview?.gateway_calls_24h ?? 0 },
                  { label: ar ? "بوابات MCP" : "Active gateways", value: overview?.gateways_total ?? 0 },
                  { label: ar ? "حسابات تحتاج إعادة ربط" : "Needs re-auth", value: overview?.connections_needs_reauth ?? 0 },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</p>
                    <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">{stat.value}</p>
                  </div>
                ))}
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-sm font-semibold">
                    {ar ? "حركة بوابة MCP خلال 7 أيام" : "7-Day Platform MCP Traffic"}
                  </h2>
                  <div className="mt-5 flex h-44 items-end gap-2" dir="ltr">
                    {(() => {
                      const series = overview?.usage_series ?? [];
                      const maxVal = Math.max(1, ...series.map((s) => s.calls));
                      return series.map((pt) => (
                        <div key={pt.date} className="flex flex-1 flex-col items-center gap-1.5">
                          <span className="font-mono text-[10px] tabular-nums text-slate-500">{pt.calls}</span>
                          <div className="flex h-28 w-full items-end justify-center gap-0.5">
                            <div
                              className="w-full max-w-6 rounded-t bg-slate-900 dark:bg-slate-100"
                              style={{ height: `${Math.max(4, Math.round((pt.calls / maxVal) * 100))}%` }}
                              title={`${pt.label}: ${pt.calls} calls`}
                            />
                            {pt.blocked > 0 && (
                              <div
                                className="w-2 rounded-t bg-amber-500"
                                style={{ height: `${Math.max(4, Math.round((pt.blocked / maxVal) * 100))}%` }}
                                title={`${pt.label}: ${pt.blocked} blocked`}
                              />
                            )}
                          </div>
                          <span className="truncate text-[10px] text-slate-500">{pt.label}</span>
                        </div>
                      ));
                    })()}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-sm font-semibold">
                    {ar ? "توزيع المشتركين حسب الباقة" : "Subscribers by Plan"}
                  </h2>
                  <div className="mt-5 space-y-3">
                    {(() => {
                      const dist = overview?.plan_distribution ?? [];
                      const maxSubs = Math.max(1, ...dist.map((d) => d.subscribers));
                      return dist.map((d) => (
                        <div key={d.plan_id} className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="font-medium">{d.name}</span>
                            <span className="font-mono tabular-nums text-slate-500">
                              {d.subscribers} · ${(d.mrr_cents / 100).toFixed(0)}/mo
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{ width: `${Math.round((d.subscribers / maxSubs) * 100)}%` }}
                            />
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Users & Roles */}
          {activeTab === "users" && (
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
                <div className="relative w-full max-w-sm">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t.search}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pe-3 ps-9 text-sm outline-none focus:border-slate-500 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs tabular-nums text-slate-500">{filteredUsers.length} {ar ? "مستخدم" : "users"}</span>
                  <button
                    type="button"
                    onClick={() => setCreateUserOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
                  >
                    <UserPlus className="size-3.5" />
                    {ar ? "إنشاء مستخدم" : "Create User"}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الصلاحية" : "Role"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الباقة" : "Plan"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "الأجهزة" : "Devices"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Status"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="font-medium">{u.name}</div>
                          <div className="text-xs text-slate-500" dir="ltr">{u.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Role for ${u.email}`}
                            value={u.role}
                            onChange={(e) => updateUser(u.id, { role: e.target.value })}
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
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
                            onChange={(e) => updateUser(u.id, { plan_id: e.target.value })}
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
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
                            onClick={() => updateUser(u.id, { is_active: !u.is_active })}
                            className={`text-xs font-medium underline-offset-4 hover:underline ${
                              u.is_active
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-red-600 dark:text-red-400"
                            }`}
                          >
                            {u.is_active ? (ar ? "نشط" : "Active") : (ar ? "معلق" : "Suspended")}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Plans & Billing */}
          {activeTab === "plans" && (
            <div className="space-y-6">
              <form
                onSubmit={handleCreatePlan}
                className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="space-y-1">
                  <label htmlFor="plan-name" className="text-xs text-slate-500">{ar ? "اسم الباقة" : "Plan name"}</label>
                  <input
                    id="plan-name"
                    value={newPlanName}
                    onChange={(e) => setNewPlanName(e.target.value)}
                    placeholder="Scale"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="plan-price" className="text-xs text-slate-500">{ar ? "السعر الشهري ($)" : "Monthly price ($)"}</label>
                  <input
                    id="plan-price"
                    type="number"
                    min="0"
                    value={newPlanPrice}
                    onChange={(e) => setNewPlanPrice(e.target.value)}
                    className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="plan-devices" className="text-xs text-slate-500">{ar ? "حد الأجهزة" : "Max devices"}</label>
                  <input
                    id="plan-devices"
                    type="number"
                    min="1"
                    value={newPlanDevices}
                    onChange={(e) => setNewPlanDevices(e.target.value)}
                    className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
                >
                  <Plus className="size-3.5" />
                  {ar ? "إضافة باقة" : "Add plan"}
                </button>
              </form>

              <div className="grid gap-4 md:grid-cols-3">
                {plans.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-base font-semibold">{p.name}</h3>
                        <span className="font-mono text-lg font-semibold tabular-nums">
                          ${(p.monthly_price_cents / 100).toFixed(0)}/mo
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{p.description}</p>
                      <dl className="mt-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                        <div className="flex justify-between">
                          <dt>{ar ? "الأجهزة" : "Devices"}</dt>
                          <dd className="font-mono tabular-nums">{p.max_devices}</dd>
                        </div>
                        <div className="flex justify-between">
                          <dt>{ar ? "بوابات MCP" : "Gateways"}</dt>
                          <dd className="font-mono tabular-nums">{p.max_gateways}</dd>
                        </div>
                        <div className="flex justify-between">
                          <dt>{ar ? "خوادم Upstreams" : "Upstreams"}</dt>
                          <dd className="font-mono tabular-nums">{p.max_upstreams}</dd>
                        </div>
                        <div className="flex justify-between">
                          <dt>{ar ? "المشتركون" : "Subscribers"}</dt>
                          <dd className="font-mono tabular-nums">{p.active_subscribers}</dd>
                        </div>
                      </dl>
                    </div>
                    <div className="mt-4 border-t border-slate-200 pt-3 text-end dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => handleDeletePlan(p.id)}
                        className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline dark:text-red-400"
                      >
                        <Trash2 className="size-3.5" />
                        {ar ? "حذف" : "Delete"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Marketplace Management */}
          {activeTab === "marketplace" && (
            <div className="space-y-6">
              <form
                onSubmit={handleCreateMarketplaceApp}
                className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="space-y-1">
                  <label htmlFor="mkt-name" className="text-xs text-slate-500">{ar ? "الاسم" : "Name"}</label>
                  <input
                    id="mkt-name"
                    required
                    value={newAppName}
                    onChange={(e) => setNewAppName(e.target.value)}
                    placeholder="Notion MCP"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="min-w-[240px] flex-1 space-y-1">
                  <label htmlFor="mkt-url" className="text-xs text-slate-500">{ar ? "رابط Endpoint" : "Endpoint URL"}</label>
                  <input
                    id="mkt-url"
                    required
                    dir="ltr"
                    value={newAppUrl}
                    onChange={(e) => setNewAppUrl(e.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <select
                  aria-label="App type"
                  value={newAppType}
                  onChange={(e) => setNewAppType(e.target.value as "mcp" | "openapi")}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="mcp">MCP</option>
                  <option value="openapi">OpenAPI</option>
                </select>
                <select
                  aria-label="Auth type"
                  value={newAppAuth}
                  onChange={(e) => setNewAppAuth(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="api_key">api_key</option>
                  <option value="bearer">bearer</option>
                  <option value="basic">basic</option>
                  <option value="custom_headers">custom_headers</option>
                  <option value="oauth2">oauth2</option>
                </select>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
                >
                  <Plus className="size-3.5" />
                  {ar ? "نشر" : "Publish"}
                </button>
              </form>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "التطبيق" : "App"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "النوع · المصادقة" : "Type · Auth"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "التثبيتات" : "Installs"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "التوثيق" : "Verified"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {marketplace.map((app) => (
                      <tr key={app.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium">{app.name}</div>
                          <div className="max-w-xs truncate font-mono text-xs text-slate-500" dir="ltr">{app.endpoint_url}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {app.app_type.toUpperCase()} · {app.auth_type}
                        </td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{app.downloads_count}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => toggleAppVerified(app)}
                            className="text-xs font-medium underline-offset-4 hover:underline"
                          >
                            {app.verified ? (ar ? "موثق" : "Verified") : (ar ? "غير موثق" : "Unverified")}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-end">
                          <button
                            type="button"
                            onClick={() => deleteMarketplaceApp(app.id)}
                            aria-label={`Delete ${app.name}`}
                            className="text-red-600 hover:underline dark:text-red-400"
                          >
                            <Trash2 className="inline size-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* OAuth Providers Registry */}
          {activeTab === "oauth" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {ar
                      ? "رابط العودة الرسمي (Redirect URI) — أضفه في إعدادات OAuth App / GitHub App لكل مزود:"
                      : "Platform Redirect / Callback URI — register this URL in each provider's OAuth / GitHub App:"}
                  </p>
                  <code
                    dir="ltr"
                    className="block truncate rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                  >
                    {oauthProviders[0]?.callback_url ?? "/api/v1/marketplace/oauth/callback"}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyCallback(oauthProviders[0]?.callback_url ?? `${window.location.origin}/api/v1/marketplace/oauth/callback`)
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  {copiedCallback ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                  {copiedCallback ? (ar ? "تم النسخ" : "Copied") : ar ? "نسخ الرابط" : "Copy URL"}
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-3 text-start">{ar ? "التطبيق / المزود" : "App / Provider"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الحالة والمصدر" : "Status · Source"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "النطاقات (Scopes)" : "Scopes"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "الحسابات النشطة" : "Active"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "إعادة الربط" : "Needs re-auth"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {oauthProviders.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="font-medium">{p.app_name}</div>
                          <div className="text-xs text-slate-500" dir="ltr">
                            {p.provider_kind} · PKCE {p.use_pkce ? "on" : "off"}
                            {p.env_prefix ? ` · ${p.env_prefix}_CLIENT_ID` : ""}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span
                            className={`font-medium ${
                              p.configured && p.enabled
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-amber-600 dark:text-amber-400"
                            }`}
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
                          <span className="text-slate-400"> · </span>
                          <span className="text-slate-500">{p.source}</span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400" dir="ltr">
                          {p.default_scopes.join(" ") || "—"}
                        </td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{p.active_connections}</td>
                        <td className="px-4 py-3 text-end font-mono tabular-nums">{p.needs_reauth_connections}</td>
                        <td className="px-4 py-3 text-end">
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => openProviderEditor(p)}
                              className="text-xs font-medium text-slate-900 underline-offset-4 hover:underline dark:text-slate-100"
                            >
                              {ar ? "إعداد" : "Configure"}
                            </button>
                            {p.has_client_secret && (
                              <button
                                type="button"
                                onClick={() => handleResetProviderSecret(p.app_id)}
                                className="text-xs text-red-600 hover:underline dark:text-red-400"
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
            </div>
          )}

          {/* Connected Accounts (Force Disconnect) */}
          {activeTab === "connections" && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "التطبيق · الحساب" : "App · Account"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Status"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "النطاقات" : "Scopes"}</th>
                    <th className="px-4 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {connections.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-xs text-slate-500">
                        {ar ? "لا توجد حسابات OAuth مرتبطة بعد." : "No OAuth accounts connected yet."}
                      </td>
                    </tr>
                  ) : (
                    connections.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="font-medium">{c.user_name || "—"}</div>
                          <div className="text-xs text-slate-500" dir="ltr">{c.user_email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{c.app_name}</div>
                          <div className="text-xs text-slate-500" dir="ltr">{c.external_account_label}</div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span
                            className={
                              c.status === "active"
                                ? "font-medium text-emerald-600 dark:text-emerald-400"
                                : "font-medium text-amber-600 dark:text-amber-400"
                            }
                          >
                            {c.status}
                          </span>
                          {c.last_error && (
                            <div className="mt-0.5 max-w-xs truncate text-[11px] text-red-500" dir="ltr">
                              {c.last_error}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-500" dir="ltr">
                          {c.scopes.join(" ") || "—"}
                        </td>
                        <td className="px-4 py-3 text-end">
                          <button
                            type="button"
                            onClick={() => handleForceDisconnectConnection(c.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline dark:text-red-400"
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
          )}

          {/* Gateways Overview */}
          {activeTab === "gateways" && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 text-start">{ar ? "البوابة" : "Gateway"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "السياسة" : "Default policy"}</th>
                    <th className="px-4 py-3 text-end">{ar ? "الحد/دقيقة" : "Rate/min"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "الجدار الناري" : "Firewall"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {gateways.map((g) => (
                    <tr key={g.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{g.name}</div>
                        <div className="font-mono text-xs text-slate-500" dir="ltr">
                          {g.slug === "default" ? "/mcp" : `/mcp/g/${g.slug}`}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs" dir="ltr">{g.owner_email}</td>
                      <td className="px-4 py-3 text-xs">{g.default_policy}</td>
                      <td className="px-4 py-3 text-end font-mono tabular-nums">{g.rate_limit_per_min}</td>
                      <td className="px-4 py-3 text-xs">{g.firewall_enabled ? (ar ? "مفعّل" : "Enabled") : (ar ? "معطّل" : "Off")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Audit Log */}
          {activeTab === "audit" && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 text-start">{ar ? "الإجراء" : "Action"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                    <th className="px-4 py-3 text-start">{ar ? "المورد" : "Resource"}</th>
                    <th className="px-4 py-3 text-end">{ar ? "الوقت" : "Time"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {audit.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-10 text-center text-xs text-slate-500">
                        {ar ? "لا توجد أحداث تدقيق بعد." : "No audit events recorded yet."}
                      </td>
                    </tr>
                  ) : (
                    audit.map((ev) => (
                      <tr key={ev.id}>
                        <td className="px-4 py-2.5 font-mono text-xs">{ev.action}</td>
                        <td className="px-4 py-2.5 text-xs" dir="ltr">{ev.user_email}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">{ev.resource_type}</td>
                        <td className="px-4 py-2.5 text-end font-mono text-xs tabular-nums text-slate-500" dir="ltr">
                          {new Date(ev.created_at).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </main>
      </div>

      {/* OAuth Provider Editor Modal */}
      {editingProvider && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="oauth-editor-title"
        >
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 id="oauth-editor-title" className="text-lg font-semibold">
                  {ar ? `إعداد مزود OAuth — ${editingProvider.app_name}` : `Configure OAuth — ${editingProvider.app_name}`}
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {ar
                    ? "يُشفّر Client Secret قبل التخزين ولا يُعاد أبداً إلى المتصفح."
                    : "Client secrets are encrypted at rest and never returned to the browser."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingProvider(null)}
                aria-label={ar ? "إغلاق" : "Close"}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOAuthProvider} className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="op-kind" className="text-xs text-slate-500">
                    {ar ? "نوع المزود" : "Provider kind"}
                  </label>
                  <select
                    id="op-kind"
                    value={pKind}
                    onChange={(e) => setPKind(e.target.value as "oauth2" | "github_app" | "oauth2_pkce")}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="oauth2">oauth2</option>
                    <option value="github_app">github_app</option>
                    <option value="oauth2_pkce">oauth2_pkce</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="op-env" className="text-xs text-slate-500">
                    {ar ? "بادئة متغيرات البيئة" : "Env var prefix"}
                  </label>
                  <input
                    id="op-env"
                    dir="ltr"
                    value={pEnvPrefix}
                    onChange={(e) => setPEnvPrefix(e.target.value)}
                    placeholder="GITHUB"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="op-client-id" className="text-xs text-slate-500">
                    Client ID
                  </label>
                  <input
                    id="op-client-id"
                    dir="ltr"
                    value={pClientId}
                    onChange={(e) => setPClientId(e.target.value)}
                    placeholder="Iv1.xxxxxxxx"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="op-client-secret" className="text-xs text-slate-500">
                    {editingProvider.has_client_secret
                      ? ar
                        ? "Client Secret (محفوظ — اتركه فارغاً للإبقاء عليه)"
                        : "Client Secret (saved — leave blank to keep)"
                      : "Client Secret"}
                  </label>
                  <input
                    id="op-client-secret"
                    type="password"
                    dir="ltr"
                    autoComplete="new-password"
                    value={pClientSecret}
                    onChange={(e) => setPClientSecret(e.target.value)}
                    placeholder={editingProvider.has_client_secret ? "••••••••••••" : "Enter secret"}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="op-auth-url" className="text-xs text-slate-500">
                    Authorize URL
                  </label>
                  <input
                    id="op-auth-url"
                    required
                    dir="ltr"
                    value={pAuthorizeUrl}
                    onChange={(e) => setPAuthorizeUrl(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="op-token-url" className="text-xs text-slate-500">
                    Token URL
                  </label>
                  <input
                    id="op-token-url"
                    required
                    dir="ltr"
                    value={pTokenUrl}
                    onChange={(e) => setPTokenUrl(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="op-userinfo-url" className="text-xs text-slate-500">
                    Userinfo URL ({ar ? "اختياري" : "optional"})
                  </label>
                  <input
                    id="op-userinfo-url"
                    dir="ltr"
                    value={pUserinfoUrl}
                    onChange={(e) => setPUserinfoUrl(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="op-revoke-url" className="text-xs text-slate-500">
                    Revoke URL ({ar ? "اختياري" : "optional"})
                  </label>
                  <input
                    id="op-revoke-url"
                    dir="ltr"
                    value={pRevokeUrl}
                    onChange={(e) => setPRevokeUrl(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="op-scopes" className="text-xs text-slate-500">
                  {ar ? "النطاقات الافتراضية (Scopes مفصولة بمسافة)" : "Default scopes (space-separated)"}
                </label>
                <input
                  id="op-scopes"
                  dir="ltr"
                  value={pScopes}
                  onChange={(e) => setPScopes(e.target.value)}
                  placeholder="read:user repo"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={pUsePkce} onChange={(e) => setPUsePkce(e.target.checked)} />
                  <span>{ar ? "تفعيل PKCE (S256)" : "Require PKCE (S256)"}</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={pEnabled} onChange={(e) => setPEnabled(e.target.checked)} />
                  <span>{ar ? "مفعّل للمستخدمين" : "Enabled for users"}</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingProvider(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </button>
                <button
                  type="submit"
                  disabled={savingProvider}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
                >
                  {savingProvider ? (ar ? "جارٍ الحفظ..." : "Saving...") : ar ? "حفظ الإعدادات" : "Save provider"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Create User Modal */}
      {createUserOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-create-user-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <h2 id="admin-create-user-title" className="text-lg font-semibold">
                {ar ? "إنشاء مستخدم جديد" : "Create New User"}
              </h2>
              <button
                type="button"
                onClick={() => setCreateUserOpen(false)}
                aria-label={ar ? "إغلاق" : "Close"}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="mt-4 space-y-3.5">
              <div className="space-y-1">
                <label htmlFor="au-name" className="text-xs text-slate-500">{ar ? "الاسم" : "Name"}</label>
                <input
                  id="au-name"
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder="Sara Ali"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="au-email" className="text-xs text-slate-500">{ar ? "البريد الإلكتروني" : "Email"}</label>
                <input
                  id="au-email"
                  type="email"
                  dir="ltr"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="sara@example.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="au-password" className="text-xs text-slate-500">
                  {ar ? "كلمة المرور (10 أحرف على الأقل)" : "Password (min 10 chars)"}
                </label>
                <input
                  id="au-password"
                  type="password"
                  dir="ltr"
                  minLength={10}
                  required
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="au-role" className="text-xs text-slate-500">{ar ? "الصلاحية" : "Role"}</label>
                  <select
                    id="au-role"
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="user">user</option>
                    <option value="auditor">auditor</option>
                    <option value="admin">admin</option>
                    <option value="super_admin">super_admin</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="au-plan" className="text-xs text-slate-500">{ar ? "الباقة" : "Plan"}</label>
                  <select
                    id="au-plan"
                    value={newUserPlanId}
                    onChange={(e) => setNewUserPlanId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCreateUserOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </button>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                >
                  {creatingUser ? (ar ? "جارٍ الإنشاء..." : "Creating...") : ar ? "إنشاء" : "Create User"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
