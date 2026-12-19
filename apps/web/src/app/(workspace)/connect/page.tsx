"use client";

import { AgentManager } from "@/components/agent-manager";
import { useLocale } from "@/lib/preferences";

export default function ConnectPage() {
  const { locale } = useLocale();

  return <AgentManager locale={locale} />;
}
