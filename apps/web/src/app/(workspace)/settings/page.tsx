"use client";

import { EmailDeliverySettings } from "@/components/email-delivery-settings";
import { OAuthConnectionsManager } from "@/components/oauth-connections-manager";
import { WorkspacePreferencesSettings } from "@/components/workspace-preferences-settings";
import { useLocale } from "@/lib/preferences";

export default function SettingsPage() {
  const { locale } = useLocale();

  return (
    <div className="space-y-6">
      <WorkspacePreferencesSettings />
      <EmailDeliverySettings locale={locale} />
      <OAuthConnectionsManager locale={locale} />
    </div>
  );
}
