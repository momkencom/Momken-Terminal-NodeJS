"use client";

import { McpDocsConsole } from "@/components/mcp-docs-console";
import { useLocale } from "@/lib/preferences";

export default function MyShellMcpPage() {
  const { locale } = useLocale();
  return <McpDocsConsole locale={locale} />;
}
