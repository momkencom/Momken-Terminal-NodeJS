"use client";

import { LocalMCPManager } from "@/components/local-mcp-manager";
import { MCPTokenManager } from "@/components/mcp-token-manager";
import { useLocale } from "@/lib/preferences";

export default function AgentsPage() {
  const { locale } = useLocale();

  return (
    <div className="space-y-6">
      <MCPTokenManager locale={locale} />
      <LocalMCPManager locale={locale} />
    </div>
  );
}
