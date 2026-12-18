"use client";

import { AgentManager } from "@/components/agent-manager";
import { useWorkspace } from "@/components/workspace-context";
import { useLocale } from "@/lib/preferences";

export default function ConnectPage() {
  const { locale } = useLocale();
  const { agentHostToLink, openAddHostDialog } = useWorkspace();

  return (
    <AgentManager
      locale={locale}
      initialHostID={agentHostToLink}
      onAddSSHDevice={openAddHostDialog}
    />
  );
}
