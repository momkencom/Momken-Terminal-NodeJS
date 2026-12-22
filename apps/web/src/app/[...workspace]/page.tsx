import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getWorkspaceSectionFromURL } from "@/lib/workspace-navigation";

async function WorkspaceRedirect({
  params,
}: {
  params: Promise<{ workspace: string[] }>;
}) {
  const { workspace } = await params;
  if (workspace[0] === "api" || workspace[0] === "_next") {
    notFound();
  }
  const pathname = `/${workspace.join("/")}`;
  const section = getWorkspaceSectionFromURL(pathname, "");
  redirect(section ? `/?section=${section}` : "/");
  return null;
}

export default function WorkspaceRoute({
  params,
}: {
  params: Promise<{ workspace: string[] }>;
}) {
  return (
    <Suspense fallback={null}>
      <WorkspaceRedirect params={params} />
    </Suspense>
  );
}
