"use client";

import Link from "next/link";
import { ArrowUpRight, BookOpenCheck, Network } from "lucide-react";
import { LocalMCPManager } from "@/components/local-mcp-manager";
import { MCPTokenManager } from "@/components/mcp-token-manager";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useLocale } from "@/lib/preferences";

export default function AgentsPage() {
  const { locale } = useLocale();
  const ar = locale === "ar";

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-2" dir={ar ? "rtl" : "ltr"}>
        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4 space-y-0">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Network className="size-4 text-primary" />
                <CardTitle className="text-base">
                  {ar ? "بوابة MCP الموحدة (MCP Gateway)" : "Unified MCP Gateway"}
                </CardTitle>
              </div>
              <CardDescription>
                {ar
                  ? "نقطة اتصال واحدة لربط وكلاء الذكاء الاصطناعي بجميع خوادم MCP مع حقن الاعتمادات المشفرة، وقواعد السياسات، وسجل تدقيق موحد."
                  : "Single endpoint routing AI agents across multiple MCP servers with encrypted auth injection, policy guardrails, approvals, and one audit trail."}
              </CardDescription>
            </div>
            <Link href="/agents/gateway" className={buttonVariants({ size: "sm", className: "gap-1.5" })}>
              {ar ? "فتح بوابة MCP" : "Open MCP Gateway"}
              <ArrowUpRight className="size-3.5" />
            </Link>
          </CardHeader>
        </Card>

        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4 space-y-0">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <BookOpenCheck className="size-4 text-primary" />
                <CardTitle className="text-base">
                  {ar ? "توثيق ومختبر أدوات MyShell MCP" : "MyShell MCP docs & live test console"}
                </CardTitle>
              </div>
              <CardDescription>
                {ar
                  ? "تحقق من نقاط اكتشاف OAuth2 PKCE، وحدّث مخططات أدوات /mcp، واختبر استدعاءات JSON-RPC 2.0 مباشرة."
                  : "Verify OAuth2 PKCE discovery, refresh live /mcp tool schemas, and run scoped JSON-RPC 2.0 calls interactively."}
              </CardDescription>
            </div>
            <Link href="/agents/myshell" className={buttonVariants({ size: "sm", variant: "outline", className: "gap-1.5" })}>
              {ar ? "فتح المختبر والتوثيق" : "Open console & docs"}
              <ArrowUpRight className="size-3.5" />
            </Link>
          </CardHeader>
        </Card>
      </div>

      <MCPTokenManager locale={locale} />
      <LocalMCPManager locale={locale} />
    </div>
  );
}
