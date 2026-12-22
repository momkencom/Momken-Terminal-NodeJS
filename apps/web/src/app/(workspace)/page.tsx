"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FleetOverviewView } from "@/components/operations/fleet-overview-view";
import {
  getWorkspaceSectionFromSearch,
  workspaceRouteBySection,
} from "@/lib/workspace-navigation";

function HomeWorkspaceContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const sectionParam = searchParams.get("section");
  const deepLinked = sectionParam
    ? getWorkspaceSectionFromSearch(`?section=${sectionParam}`)
    : undefined;

  useEffect(() => {
    if (deepLinked && deepLinked !== "fleet") {
      router.replace(workspaceRouteBySection[deepLinked]);
    }
  }, [deepLinked, router]);

  return <FleetOverviewView />;
}

export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <HomeWorkspaceContent />
    </Suspense>
  );
}
