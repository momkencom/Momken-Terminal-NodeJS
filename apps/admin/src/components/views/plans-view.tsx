"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useAdmin } from "@/components/providers";
import { formatCurrencyCents } from "@/lib/format";
import type { AdminPlanRow } from "@/lib/types";

export function PlansView() {
  const { ar } = useAdmin();
  const [plans, setPlans] = useState<AdminPlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priceDollars, setPriceDollars] = useState("49");
  const [maxDevices, setMaxDevices] = useState("10");
  const [maxGateways, setMaxGateways] = useState("3");
  const [maxUpstreams, setMaxUpstreams] = useState("10");
  const [maxCalls, setMaxCalls] = useState("120");
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AdminPlanRow | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/admin/plans", { cache: "no-store" });
      if (res.ok) setPlans(await res.json());
    } catch {
      toast.error(ar ? "تعذّر تحميل الباقات" : "Failed to load plans");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/v1/admin/plans", { cache: "no-store" });
        if (!cancelled && res.ok) setPlans(await res.json());
      } catch {
        if (!cancelled) {
          toast.error(
            document.documentElement.lang === "ar"
              ? "تعذّر تحميل الباقات"
              : "Failed to load plans",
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

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const res = await fetch("/api/v1/admin/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          monthly_price_cents: Math.round(Number(priceDollars || 0) * 100),
          max_devices: Number(maxDevices || 5),
          max_gateways: Number(maxGateways || 2),
          max_upstreams: Number(maxUpstreams || 5),
          max_calls_per_min: Number(maxCalls || 60),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? "تمت إضافة الباقة" : "Plan created");
      setName("");
      setDescription("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل إضافة الباقة" : "Failed to create plan");
    } finally {
      setCreating(false);
    }
  }

  async function confirmDeletePlan() {
    if (!pendingDelete) return;
    setConfirmBusy(true);
    try {
      const res = await fetch(`/api/v1/admin/plans/${pendingDelete.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || `HTTP ${res.status}`);
        return;
      }
      toast.success(ar ? "تم حذف الباقة" : "Plan deleted");
      setPendingDelete(null);
      await load();
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {ar
            ? "إدارة باقات الاشتراك وحدود الاستخدام والأسعار الشهرية."
            : "Manage subscription tiers, resource quotas, and monthly pricing."}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-muted disabled:opacity-60"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{ar ? "تحديث" : "Refresh"}</span>
        </button>
      </div>

      <form
        onSubmit={handleCreate}
        className="grid gap-3 rounded-2xl border border-border bg-card p-5 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-1">
          <label className="block text-xs font-medium">{ar ? "اسم الباقة" : "Plan name"}</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Scale"
            className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 text-sm"
          />
        </div>
        <div className="space-y-1 sm:col-span-2 lg:col-span-2">
          <label className="block text-xs font-medium">{ar ? "الوصف" : "Description"}</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={ar ? "مناسبة للفرق النامية" : "For growing infrastructure teams"}
            className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium">{ar ? "السعر الشهري ($)" : "Monthly price ($)"}</label>
          <input
            type="number"
            min="0"
            value={priceDollars}
            onChange={(e) => setPriceDollars(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-sm tabular-nums"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium">{ar ? "الأجهزة" : "Max devices"}</label>
          <input
            type="number"
            min="1"
            value={maxDevices}
            onChange={(e) => setMaxDevices(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-sm tabular-nums"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium">{ar ? "البوابات" : "Max gateways"}</label>
          <input
            type="number"
            min="1"
            value={maxGateways}
            onChange={(e) => setMaxGateways(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-sm tabular-nums"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium">{ar ? "الخوادم المتصلة" : "Max upstreams"}</label>
          <input
            type="number"
            min="1"
            value={maxUpstreams}
            onChange={(e) => setMaxUpstreams(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-sm tabular-nums"
          />
        </div>
        <div className="flex items-end gap-2">
          <div className="flex-1 space-y-1">
            <label className="block text-xs font-medium">{ar ? "طلب/دقيقة" : "Calls/min"}</label>
            <input
              type="number"
              min="10"
              value={maxCalls}
              onChange={(e) => setMaxCalls(e.target.value)}
              className="min-h-[40px] w-full rounded-lg border border-input bg-background px-3 font-mono text-sm tabular-nums"
            />
          </div>
          <button
            type="submit"
            disabled={creating}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            <Plus className="size-3.5" />
            <span>{ar ? "إضافة" : "Add"}</span>
          </button>
        </div>
      </form>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((p) => (
          <div key={p.id} className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold text-foreground">{p.name}</h3>
                <span className="font-mono text-xl font-semibold tabular-nums text-foreground" dir="ltr">
                  {formatCurrencyCents(p.monthly_price_cents)}
                  <span className="text-xs font-normal text-muted-foreground">/mo</span>
                </span>
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground" dir="auto">
                {p.description || "—"}
              </p>
              <dl className="mt-4 space-y-2 border-t border-border pt-4 text-xs">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{ar ? "الأجهزة" : "Devices"}</dt>
                  <dd className="font-mono tabular-nums text-foreground">{p.max_devices}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{ar ? "البوابات" : "Gateways"}</dt>
                  <dd className="font-mono tabular-nums text-foreground">{p.max_gateways}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{ar ? "الخوادم المتصلة" : "Upstreams"}</dt>
                  <dd className="font-mono tabular-nums text-foreground">{p.max_upstreams}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{ar ? "استدعاءات/دقيقة" : "Calls/min"}</dt>
                  <dd className="font-mono tabular-nums text-foreground">{p.max_calls_per_min}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{ar ? "المشتركون النشطون" : "Active subscribers"}</dt>
                  <dd className="font-mono font-medium tabular-nums text-foreground">{p.active_subscribers}</dd>
                </div>
              </dl>
            </div>
            <div className="mt-4 border-t border-border pt-3 text-end">
              <button
                type="button"
                onClick={() => setPendingDelete(p)}
                className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-destructive hover:underline sm:min-h-[36px]"
              >
                <Trash2 className="size-3.5" />
                <span>{ar ? "حذف الباقة" : "Delete plan"}</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={ar ? "تأكيد حذف الباقة" : "Delete subscription plan"}
        description={
          pendingDelete
            ? ar
              ? `هل تريد حذف باقة "${pendingDelete.name}" نهائياً؟ لا يمكن التراجع عن هذا الإجراء.`
              : `Permanently delete the "${pendingDelete.name}" plan? This action cannot be undone.`
            : ""
        }
        confirmLabel={ar ? "حذف الباقة" : "Delete plan"}
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        busy={confirmBusy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDeletePlan}
      />
    </div>
  );
}
