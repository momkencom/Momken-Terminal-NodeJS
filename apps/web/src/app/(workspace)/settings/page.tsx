"use client";

import Link from "next/link";
import { ArrowUpRight, CreditCard } from "lucide-react";
import { AlertThresholdsSettings } from "@/components/alert-thresholds-settings";
import { EmailDeliverySettings } from "@/components/email-delivery-settings";
import { MonitoringSchedulerSettings } from "@/components/monitoring-scheduler-settings";
import { OAuthConnectionsManager } from "@/components/oauth-connections-manager";
import { WebhookSettings } from "@/components/webhook-settings";
import { WorkspacePreferencesSettings } from "@/components/workspace-preferences-settings";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useLocale } from "@/lib/preferences";

export default function SettingsPage() {
  const { locale } = useLocale();
  const ar = locale === "ar";

  return (
    <div className="space-y-6">
      <Card className="border-primary/25 bg-card">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 py-5">
          <div className="flex items-start gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <CreditCard className="size-5" />
            </div>
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-foreground">
                {ar ? "الباقة والحدود والحسابات المرتبطة" : "Plan, Quotas & Connected Accounts"}
              </h2>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "تابع استهلاكك الفعلي للأجهزة وبوابات MCP والخوادم المتصلة وحسابات OAuth الرسمية ومقارنة الباقات."
                  : "View real usage against your plan limits, 7-day MCP traffic, upgrade options, and official OAuth connections."}
              </p>
            </div>
          </div>
          <Button size="sm" nativeButton={false} render={<Link href="/settings/billing" />}>
            {ar ? "فتح الفوترة والباقات" : "Open Billing & Quotas"}
            <ArrowUpRight className="size-3.5" />
          </Button>
        </CardContent>
      </Card>
      <WorkspacePreferencesSettings />
      <AlertThresholdsSettings locale={locale} />
      <MonitoringSchedulerSettings locale={locale} />
      <WebhookSettings locale={locale} />
      <EmailDeliverySettings locale={locale} />
      <OAuthConnectionsManager locale={locale} />
    </div>
  );
}
