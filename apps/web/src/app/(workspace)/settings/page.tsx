"use client";

import { AlertThresholdsSettings } from "@/components/alert-thresholds-settings";
import { EmailDeliverySettings } from "@/components/email-delivery-settings";
import { MonitoringSchedulerSettings } from "@/components/monitoring-scheduler-settings";
import { OAuthConnectionsManager } from "@/components/oauth-connections-manager";
import { WebhookSettings } from "@/components/webhook-settings";
import { WorkspacePreferencesSettings } from "@/components/workspace-preferences-settings";
import { useLocale } from "@/lib/preferences";

export default function SettingsPage() {
  const { locale } = useLocale();

  return (
    <div className="space-y-6">
      <WorkspacePreferencesSettings />
      <AlertThresholdsSettings locale={locale} />
      <MonitoringSchedulerSettings locale={locale} />
      <WebhookSettings locale={locale} />
      <EmailDeliverySettings locale={locale} />
      <OAuthConnectionsManager locale={locale} />
    </div>
  );
}
