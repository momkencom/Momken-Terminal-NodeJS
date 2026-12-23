"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { LogOut, RefreshCw, Search, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useAdmin } from "@/components/providers";
import { formatDateTime, parseUserAgentShort } from "@/lib/format";
import type { AdminPlanRow, AdminSessionRow, AdminUserRow } from "@/lib/types";

type UsersTab = "users" | "sessions";

export function UsersView() {
  const { ar, session: currentUser } = useAdmin();
  const [tab, setTab] = useState<UsersTab>("users");
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [plans, setPlans] = useState<AdminPlanRow[]>([]);
  const [sessions, setSessions] = useState<AdminSessionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("user");
  const [planId, setPlanId] = useState("plan_free");
  const [creating, setCreating] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    | { kind: "suspend"; userId: string; email: string }
    | { kind: "revoke_all"; userId: string; email: string }
    | { kind: "revoke_one"; prefix: string; email: string }
    | null
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, pRes, sRes] = await Promise.all([
        fetch("/api/v1/admin/users", { cache: "no-store" }),
        fetch("/api/v1/admin/plans", { cache: "no-store" }),
        fetch("/api/v1/admin/sessions", { cache: "no-store" }),
      ]);
      if (uRes.ok) setUsers(await uRes.json());
      if (pRes.ok) {
        const planList = (await pRes.json()) as AdminPlanRow[];
        setPlans(planList);
        if (planList.length > 0 && !planList.some((p) => p.id === planId)) {
          setPlanId(planList[0].id);
        }
      }
      if (sRes.ok) setSessions(await sRes.json());
    } catch {
      toast.error(ar ? "تعذّر تحميل المستخدمين والجلسات" : "Failed to load users and sessions");
    } finally {
      setLoading(false);
    }
  }, [ar, planId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [uRes, pRes, sRes] = await Promise.all([
          fetch("/api/v1/admin/users", { cache: "no-store" }),
          fetch("/api/v1/admin/plans", { cache: "no-store" }),
          fetch("/api/v1/admin/sessions", { cache: "no-store" }),
        ]);
        if (!cancelled && uRes.ok) setUsers(await uRes.json());
        if (!cancelled && pRes.ok) {
          const planList = (await pRes.json()) as AdminPlanRow[];
          if (!cancelled) {
            setPlans(planList);
            if (planList.length > 0) {
              setPlanId((prev) =>
                planList.some((p) => p.id === prev) ? prev : planList[0].id,
              );
            }
          }
        }
        if (!cancelled && sRes.ok) setSessions(await sRes.json());
      } catch {
        if (!cancelled) {
          toast.error(
            document.documentElement.lang === "ar"
              ? "تعذّر تحميل المستخدمين والجلسات"
              : "Failed to load users and sessions",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== "all" && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.user_email.toLowerCase().includes(q) ||
        s.user_name.toLowerCase().includes(q) ||
        s.ip_address.toLowerCase().includes(q),
    );
  }, [sessions, search]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch("/api/v1/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          password,
          role,
          plan_id: planId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? "تم إنشاء الحساب بنجاح" : "User account created");
      setCreateOpen(false);
      setName("");
      setEmail("");
      setPassword("");
      setRole("user");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل إنشاء الحساب" : "Create failed");
    } finally {
      setCreating(false);
    }
  }

  async function patchUser(userId: string, patch: Record<string, unknown>) {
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
    toast.success(ar ? "تم تحديث الحساب" : "Account updated");
    await load();
  }

  async function runConfirmedAction() {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      if (confirmAction.kind === "suspend") {
        await patchUser(confirmAction.userId, { is_active: false });
      } else if (confirmAction.kind === "revoke_all") {
        const res = await fetch(`/api/v1/admin/users/${confirmAction.userId}/revoke-sessions`, { method: "POST" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(data?.message || `HTTP ${res.status}`);
          return;
        }
        toast.success(
          ar
            ? `تم إنهاء ${data.revoked_count ?? 0} جلسة للمستخدم ${confirmAction.email}`
            : `Revoked ${data.revoked_count ?? 0} session(s) for ${confirmAction.email}`,
        );
        await load();
      } else {
        const res = await fetch(`/api/v1/admin/sessions/${confirmAction.prefix}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(data?.message || `HTTP ${res.status}`);
          return;
        }
        toast.success(ar ? "تم إنهاء الجلسة" : "Session revoked");
        await load();
      }
      setConfirmAction(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex w-fit items-center gap-1 rounded-lg bg-muted p-1">
          <button
            type="button"
            onClick={() => setTab("users")}
            className={`min-h-[44px] rounded-md px-3.5 text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[36px] ${
              tab === "users"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {ar ? `المستخدمون (${users.length})` : `Users (${users.length})`}
          </button>
          <button
            type="button"
            onClick={() => setTab("sessions")}
            className={`min-h-[44px] rounded-md px-3.5 text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[36px] ${
              tab === "sessions"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {ar ? `الجلسات النشطة (${sessions.length})` : `Active sessions (${sessions.length})`}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{ar ? "تحديث" : "Refresh"}</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:opacity-90 whitespace-nowrap"
          >
            <UserPlus className="size-3.5" />
            <span>{ar ? "إنشاء مستخدم" : "Create user"}</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === "users"
                ? ar
                  ? "بحث بالاسم أو البريد أو الصلاحية..."
                  : "Search name, email, or role..."
                : ar
                  ? "بحث بالبريد أو عنوان IP..."
                  : "Search email or IP address..."
            }
            className="min-h-[40px] w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm outline-none focus:border-foreground focus:ring-2 focus:ring-ring/30"
          />
        </div>
        {tab === "users" && (
          <select
            aria-label={ar ? "تصفية حسب الصلاحية" : "Filter by role"}
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-input bg-background px-3 text-xs outline-none focus:border-foreground"
          >
            <option value="all">{ar ? "كل الصلاحيات" : "All roles"}</option>
            <option value="user">user</option>
            <option value="auditor">auditor</option>
            <option value="admin">admin</option>
            <option value="super_admin">super_admin</option>
          </select>
        )}
      </div>

      {tab === "users" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          {/* Mobile card list */}
          <div className="divide-y divide-border md:hidden">
            {filteredUsers.map((u) => {
              const isSelf = currentUser?.id === u.id;
              return (
                <div key={u.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        {u.name}
                        {isSelf && (
                          <span className="ms-1.5 text-xs font-normal text-muted-foreground">
                            ({ar ? "أنت" : "you"})
                          </span>
                        )}
                      </p>
                      <p className="truncate text-start text-xs text-muted-foreground" dir="ltr">
                        {u.email} · {u.devices_count} {ar ? "جهاز" : "devices"}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isSelf}
                      onClick={() => {
                        if (u.is_active) setConfirmAction({ kind: "suspend", userId: u.id, email: u.email });
                        else void patchUser(u.id, { is_active: true });
                      }}
                      className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end px-1 text-xs font-medium disabled:opacity-50 sm:min-h-[36px] ${
                        u.is_active ? "text-[#10a37f]" : "text-destructive"
                      }`}
                    >
                      {u.is_active ? (ar ? "نشط" : "Active") : ar ? "معلق" : "Suspended"}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label={`Role for ${u.email}`}
                      value={u.role}
                      disabled={isSelf}
                      onChange={(e) => void patchUser(u.id, { role: e.target.value })}
                      className="min-h-[44px] rounded-lg border border-input bg-background px-2.5 text-xs disabled:opacity-60"
                    >
                      <option value="user">user</option>
                      <option value="auditor">auditor</option>
                      <option value="admin">admin</option>
                      <option value="super_admin">super_admin</option>
                    </select>
                    <select
                      aria-label={`Plan for ${u.email}`}
                      value={u.plan_id ?? ""}
                      onChange={(e) => void patchUser(u.id, { plan_id: e.target.value })}
                      className="min-h-[44px] rounded-lg border border-input bg-background px-2.5 text-xs"
                    >
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  {!isSelf && (
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ kind: "revoke_all", userId: u.id, email: u.email })}
                      className="inline-flex min-h-[36px] items-center gap-1.5 text-xs text-muted-foreground hover:text-destructive"
                    >
                      <LogOut className="size-3.5" />
                      <span>{ar ? "إنهاء جميع الجلسات" : "Revoke all sessions"}</span>
                    </button>
                  )}
                </div>
              );
            })}
            {!loading && filteredUsers.length === 0 && (
              <p className="p-8 text-center text-xs text-muted-foreground">
                {ar ? "لا يوجد مستخدمون مطابقون للبحث." : "No matching users found."}
              </p>
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-border text-xs font-medium text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "الصلاحية" : "Role"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "الباقة" : "Plan"}</th>
                  <th className="px-4 py-3 text-end">{ar ? "الأجهزة" : "Devices"}</th>
                  <th className="px-4 py-3 text-end">{ar ? "البوابات" : "Gateways"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-5 py-3 text-end">{ar ? "الجلسات" : "Sessions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredUsers.map((u) => {
                  const isSelf = currentUser?.id === u.id;
                  return (
                    <tr key={u.id} className="transition-colors hover:bg-muted/40">
                      <td className="px-5 py-3">
                        <div className="font-medium text-foreground">
                          {u.name}
                          {isSelf && (
                            <span className="ms-1.5 text-xs font-normal text-muted-foreground">
                              ({ar ? "أنت" : "you"})
                            </span>
                          )}
                        </div>
                        <div className="text-start text-xs text-muted-foreground" dir="ltr">
                          {u.email}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Role for ${u.email}`}
                          value={u.role}
                          disabled={isSelf}
                          onChange={(e) => void patchUser(u.id, { role: e.target.value })}
                          className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs disabled:opacity-60"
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
                          onChange={(e) => void patchUser(u.id, { plan_id: e.target.value })}
                          className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                        >
                          {plans.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-end font-mono tabular-nums">{u.devices_count}</td>
                      <td className="px-4 py-3 text-end font-mono tabular-nums">{u.gateways_count}</td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() => {
                            if (u.is_active) setConfirmAction({ kind: "suspend", userId: u.id, email: u.email });
                            else void patchUser(u.id, { is_active: true });
                          }}
                          className={`text-xs font-medium hover:underline disabled:opacity-50 ${
                            u.is_active ? "text-[#10a37f]" : "text-destructive"
                          }`}
                        >
                          {u.is_active ? (ar ? "نشط" : "Active") : ar ? "معلق" : "Suspended"}
                        </button>
                      </td>
                      <td className="px-5 py-3 text-end">
                        {isSelf ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ kind: "revoke_all", userId: u.id, email: u.email })}
                            className="text-xs font-medium text-muted-foreground hover:text-destructive"
                          >
                            {ar ? "إنهاء الكل" : "Revoke all"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!loading && filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-xs text-muted-foreground">
                      {ar ? "لا يوجد مستخدمون مطابقون للبحث." : "No matching users found."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="divide-y divide-border md:hidden">
            {filteredSessions.map((s) => (
              <div key={s.id_prefix} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{s.user_email}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {parseUserAgentShort(s.user_agent)} · {s.user_role}
                    </p>
                  </div>
                  {s.is_current ? (
                    <span className="shrink-0 text-xs font-medium text-[#10a37f]">
                      {ar ? "جلستك" : "Current"}
                    </span>
                  ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ kind: "revoke_one", prefix: s.id_prefix, email: s.user_email })}
                        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end text-xs font-medium text-destructive hover:underline sm:min-h-[36px]"
                      >
                        {ar ? "إنهاء" : "Revoke"}
                      </button>
                  )}
                </div>
                <p className="text-start font-mono text-[11px] tabular-nums text-muted-foreground" dir="ltr">
                  {s.ip_address || "—"} · {formatDateTime(s.last_seen_at, ar ? "ar" : "en")}
                </p>
              </div>
            ))}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-border text-xs font-medium text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 text-start">{ar ? "المستخدم" : "User"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "العميل" : "Client"}</th>
                  <th className="px-4 py-3 text-start">IP</th>
                  <th className="px-4 py-3 text-start">{ar ? "آخر ظهور" : "Last seen"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "تنتهي في" : "Expires"}</th>
                  <th className="px-5 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredSessions.map((s) => (
                  <tr key={s.id_prefix} className="hover:bg-muted/40">
                    <td className="px-5 py-3">
                      <div className="font-medium text-foreground">{s.user_name || s.user_email}</div>
                      <div className="text-xs text-muted-foreground" dir="ltr">
                        {s.user_email} · {s.user_role}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {parseUserAgentShort(s.user_agent)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums" dir="ltr">
                      {s.ip_address || "—"}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-muted-foreground">
                      {formatDateTime(s.last_seen_at, ar ? "ar" : "en")}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-muted-foreground">
                      {formatDateTime(s.expires_at, ar ? "ar" : "en")}
                    </td>
                    <td className="px-5 py-3 text-end">
                      {s.is_current ? (
                        <span className="text-xs font-medium text-[#10a37f]">
                          {ar ? "جلستك الحالية" : "Current session"}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ kind: "revoke_one", prefix: s.id_prefix, email: s.user_email })}
                          className="text-xs font-medium text-destructive hover:underline"
                        >
                          {ar ? "إنهاء" : "Revoke"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!loading && filteredSessions.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-xs text-muted-foreground">
                      {ar ? "لا توجد جلسات نشطة." : "No active sessions found."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create User Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-semibold text-foreground">
                {ar ? "إنشاء مستخدم جديد" : "Create new user"}
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label={ar ? "إغلاق" : "Close"}
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="mt-4 space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-medium">{ar ? "الاسم" : "Name"}</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-input bg-background px-3 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">{ar ? "البريد الإلكتروني" : "Email"}</label>
                <input
                  required
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-input bg-background px-3 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">
                  {ar ? "كلمة المرور (10 أحرف على الأقل)" : "Password (min 10 chars)"}
                </label>
                <input
                  required
                  minLength={10}
                  type="password"
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-input bg-background px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium">{ar ? "الصلاحية" : "Role"}</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="user">user</option>
                    <option value="auditor">auditor</option>
                    <option value="admin">admin</option>
                    <option value="super_admin">super_admin</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium">{ar ? "الباقة" : "Plan"}</label>
                  <select
                    value={planId}
                    onChange={(e) => setPlanId(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-input bg-background px-2.5 text-xs"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="min-h-[40px] rounded-lg border border-border px-4 text-xs font-medium text-foreground hover:bg-muted"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="min-h-[40px] rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
                >
                  {creating ? (ar ? "جارٍ الإنشاء..." : "Creating...") : ar ? "إنشاء" : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction?.kind === "suspend"
            ? ar
              ? "تأكيد تعليق الحساب"
              : "Suspend user account"
            : confirmAction?.kind === "revoke_all"
              ? ar
                ? "إنهاء جميع الجلسات"
                : "Revoke all user sessions"
              : ar
                ? "إنهاء الجلسة النشطة"
                : "Revoke active session"
        }
        description={
          confirmAction?.kind === "suspend"
            ? ar
              ? `سيتم منع المستخدم ${confirmAction.email} من تسجيل الدخول حتى إعادة تفعيل حسابه.`
              : `Suspend ${confirmAction.email}? They will be blocked from signing in until reactivated.`
            : confirmAction?.kind === "revoke_all"
              ? ar
                ? `سيتم تسجيل خروج ${confirmAction.email} من جميع الأجهزة فوراً.`
                : `Sign ${confirmAction.email} out of all active devices immediately?`
              : confirmAction?.kind === "revoke_one"
                ? ar
                  ? `سيتم إنهاء هذه الجلسة للمستخدم ${confirmAction.email} فوراً.`
                  : `Revoke this session for ${confirmAction.email} immediately?`
                : ""
        }
        confirmLabel={
          confirmAction?.kind === "suspend"
            ? ar
              ? "تعليق الحساب"
              : "Suspend user"
            : ar
              ? "إنهاء"
              : "Revoke"
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        busy={confirmBusy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={runConfirmedAction}
      />
    </div>
  );
}
