"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AgentManager } from "@/components/agent-manager";
import { useWorkspace } from "@/components/workspace-context";
import { useLocale } from "@/lib/preferences";
import {
  getWorkspaceSectionFromSearch,
  workspaceRouteBySection,
} from "@/lib/workspace-navigation";

function HomeWorkspaceContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const { agentHostToLink, openAddHostDialog } = useWorkspace();

  const sectionParam = searchParams.get("section");
  const deepLinked = sectionParam
    ? getWorkspaceSectionFromSearch(`?section=${sectionParam}`)
    : undefined;

  useEffect(() => {
    if (deepLinked) {
      router.replace(workspaceRouteBySection[deepLinked]);
    }
  }, [deepLinked, router]);

  return (
    <AgentManager
      locale={locale}
      initialHostID={agentHostToLink}
      onAddSSHDevice={openAddHostDialog}
    />
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <HomeWorkspaceContent />
    </Suspense>
  );
}
