import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Check,
  KeyRound,
  LockKeyhole,
  Play,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { resolveMarketingLocale, type MarketingSearchParams } from "@/lib/marketing-locale";
import {
  MarketingBackground,
  MarketingFooter,
  MarketingHeader,
  MarketingSuspenseFallback,
} from "@/components/marketing-chrome";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "MCP & OAuth2",
    description:
      "Connect MCP-compatible AI assistants using Streamable HTTP, OAuth2 PKCE S256 discovery, scoped read/write/exec permissions, and the live MyShell test console.",
    alternates: { canonical: "/marketing/mcp" },
  };
}

const copy = {
  en: {
    eyebrow: "AI AGENTS & MCP",
    title: "Scoped infrastructure tools",
    accent: "for MCP clients.",
    intro:
      "Expose your devices through a standard Streamable HTTP MCP server secured with OAuth2 PKCE S256, per-scope authorization, and an interactive MyShell console inside your workspace.",
    ctaConsole: "Open MyShell console",
    ctaSecurity: "Read security model",
    oauthTitle: "OAuth2 Discovery & Registration",
    oauthSub:
      "Clients discover endpoints automatically and register dynamically before initiating PKCE S256 authorization.",
    endpoints: [
      ["POST", "/mcp", "Streamable HTTP JSON-RPC 2.0 endpoint (initialize, tools/list, tools/call)"],
      ["GET", "/.well-known/oauth-protected-resource/mcp", "Protected resource metadata advertising scopes & bearer auth"],
      ["GET", "/.well-known/oauth-authorization-server", "OAuth2 authorization server metadata with S256 PKCE"],
      ["POST", "/oauth/register", "RFC 7591 dynamic client registration (HTTPS or loopback redirect URIs)"],
    ] as const,
    scopesTitle: "Least-privilege scopes",
    scopesSub: "Every MCP tool declares and enforces its required scope server-side.",
    scopes: [
      {
        name: "read",
        desc: "Inspect fleet telemetry, active resource alerts, gateway topologies, and secret metadata.",
        tools: ["fleet_overview", "device_alerts_list", "marketplace_list_apps", "gateway_list", "billing_quota_status", "secrets_list_metadata"],
      },
      {
        name: "write",
        desc: "Acknowledge and resolve active device alerts, reset gateway circuits, and manage marketplace apps.",
        tools: ["device_alert_acknowledge", "device_alert_resolve", "gateway_reset_circuit", "marketplace_app_inspect"],
      },
      {
        name: "exec",
        desc: "Perform automated triage, policy audits, security posture reviews, and scheduled job checks.",
        tools: ["incident_triage", "fleet_health_audit", "security_posture_review", "gateway_policy_check"],
      },
    ],
    consoleTitle: "Test everything live in MyShell",
    consoleText:
      "Signed-in users can open /agents/myshell to check OAuth2 discovery metadata, test dynamic client registration, paste a short-lived Bearer token strictly in memory, refresh tools/list, and execute JSON-RPC tools/call payloads.",
    consolePoints: [
      "Tokens stay strictly in memory — never written to localStorage or URLs",
      "Tracks MCP-Session-Id across initialize, tools/list, and tools/call",
      "Covers built-in tools plus connected local MCP servers",
    ],
  },
  ar: {
    eyebrow: "وكلاء الذكاء الاصطناعي وMCP",
    title: "أدوات بنية تحتية محددة النطاق",
    accent: "لعملاء MCP.",
    intro:
      "أتِح أجهزتك عبر خادم MCP قياسي باستخدام Streamable HTTP ومحمي بـ OAuth2 PKCE S256 وصلاحيات مفصّلة لكل أداة، مع لوحة اختبار MyShell تفاعلية داخل مساحة العمل.",
    ctaConsole: "افتح لوحة MyShell",
    ctaSecurity: "اقرأ نموذج الأمان",
    oauthTitle: "اكتشاف OAuth2 والتسجيل الديناميكي",
    oauthSub:
      "يكتشف العميل نقاط النهاية تلقائياً ويسجّل نفسه ديناميكياً قبل بدء تفويض PKCE S256.",
    endpoints: [
      ["POST", "/mcp", "نقطة Streamable HTTP لبروتوكول JSON-RPC 2.0 (initialize, tools/list, tools/call)"],
      ["GET", "/.well-known/oauth-protected-resource/mcp", "بيانات المورد المحمي والنطاقات المطلوبة"],
      ["GET", "/.well-known/oauth-authorization-server", "بيانات خادم التفويض مع دعم PKCE S256"],
      ["POST", "/oauth/register", "تسجيل ديناميكي للعملاء وفق RFC 7591 (HTTPS أو loopback فقط)"],
    ] as const,
    scopesTitle: "صلاحيات بأقل امتياز ممكن",
    scopesSub: "كل أداة MCP تعلن نطاقها وتفرضه في الخادم قبل التنفيذ.",
    scopes: [
      {
        name: "read",
        desc: "استكشاف قياسات الأسطول، وتنبيهات الموارد، وطوبولوجيا البوابات، والبيانات الوصفية للأسرار.",
        tools: ["fleet_overview", "device_alerts_list", "marketplace_list_apps", "gateway_list", "billing_quota_status", "secrets_list_metadata"],
      },
      {
        name: "write",
        desc: "تأكيد تنبيهات الأجهزة وحلها، وإعادة ضبط قواطع البوابات، وإدارة تطبيقات المتجر.",
        tools: ["device_alert_acknowledge", "device_alert_resolve", "gateway_reset_circuit", "marketplace_app_inspect"],
      },
      {
        name: "exec",
        desc: "إجراء تشخيص تلقائي للحوادث، وفحص السياسات، ومراجعة الأمان، وتتبع جداول المهام.",
        tools: ["incident_triage", "fleet_health_audit", "security_posture_review", "gateway_policy_check"],
      },
    ],
    consoleTitle: "اختبر كل شيء مباشرة في MyShell",
    consoleText:
      "يمكن للمستخدمين المسجلين فتح /agents/myshell لفحص بيانات اكتشاف OAuth2 واختبار تسجيل العميل الديناميكي ولصق رمز Bearer في الذاكرة فقط وتحديث tools/list وتنفيذ tools/call مباشرة.",
    consolePoints: [
      "الرموز تبقى في الذاكرة فقط — لا تُحفظ أبداً في localStorage أو الروابط",
      "يتتبع ترويسة MCP-Session-Id عبر initialize وtools/list وtools/call",
      "يدعم الأدوات المدمجة بالإضافة إلى خوادم MCP المحلية المربوطة",
    ],
  },
} as const;

async function McpContent({ searchParams }: { searchParams: MarketingSearchParams }) {
  const locale = await resolveMarketingLocale(searchParams);
  const ar = locale === "ar";
  const t = copy[locale];

  return (
    <main
      dir={ar ? "rtl" : "ltr"}
      lang={locale}
      className="min-h-screen overflow-x-clip bg-[#0d0d0d] text-[#ececec] selection:bg-white/20"
    >
      <MarketingBackground />
      <MarketingHeader locale={locale} basePath="/marketing/mcp" />

      <section className="relative z-10 mx-auto max-w-7xl px-4 pb-16 pt-14 sm:px-8 sm:pt-20">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/5 px-3.5 py-1.5 text-[11px] font-medium tracking-[.1em] text-[#b4b4b4]">
          <Bot size={13} />
          {t.eyebrow}
        </div>
        <h1 className="max-w-3xl text-[clamp(2.2rem,5.2vw,4.2rem)] font-semibold leading-[1.08] tracking-tight text-white">
          {t.title}
          <span className="block text-[#8e8ea0]">{t.accent}</span>
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-8 text-[#b4b4b4] sm:text-lg">{t.intro}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/agents/myshell"
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#0d0d0d] transition-colors hover:bg-[#ececec]"
          >
            <Play size={14} />
            {t.ctaConsole}
          </Link>
          <Link
            href={`/marketing/security?lang=${locale}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 bg-transparent px-6 py-3 text-sm font-medium text-[#ececec] transition-colors hover:bg-white/8"
          >
            <ShieldCheck size={15} />
            {t.ctaSecurity}
          </Link>
        </div>
      </section>

      <section className="relative z-10 border-y border-white/10 bg-[#171717] py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-8">
          <div className="mb-10 max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-4xl">
              {t.oauthTitle}
            </h2>
            <p className="mt-3 text-sm leading-7 text-[#b4b4b4] sm:text-base">{t.oauthSub}</p>
          </div>
          <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#212121]">
            {t.endpoints.map(([method, path, desc]) => (
              <div
                key={path}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-[11px] font-semibold text-[#10a37f]">
                    {method}
                  </span>
                  <code className="break-all font-mono text-xs text-white sm:text-sm" dir="ltr">
                    {path}
                  </code>
                </div>
                <p className="text-xs leading-6 text-[#b4b4b4] sm:max-w-md sm:text-end">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="relative z-10 py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-8">
          <div className="mb-10 max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-4xl">
              {t.scopesTitle}
            </h2>
            <p className="mt-3 text-sm leading-7 text-[#b4b4b4] sm:text-base">{t.scopesSub}</p>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {t.scopes.map((scope) => (
              <article
                key={scope.name}
                className="rounded-2xl border border-white/10 bg-[#171717] p-6"
              >
                <div className="mb-4 inline-flex items-center gap-2 font-mono text-xs font-semibold text-white">
                  <KeyRound size={14} className="text-[#10a37f]" />
                  {scope.name}
                </div>
                <p className="text-sm leading-7 text-[#b4b4b4]">{scope.desc}</p>
                <p className="mt-5 border-t border-white/10 pt-5 font-mono text-[11px] leading-6 text-[#8e8ea0]" dir="ltr">
                  {scope.tools.join(" · ")}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="relative z-10 border-t border-white/10 bg-[#171717] py-16 sm:py-24">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-8 lg:grid-cols-[1.05fr_.95fr]">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-4xl">
              {t.consoleTitle}
            </h2>
            <p className="mt-4 text-sm leading-8 text-[#b4b4b4] sm:text-base">{t.consoleText}</p>
            <ul className="mt-6 space-y-3 text-sm text-[#ececec]">
              {t.consolePoints.map((pt) => (
                <li key={pt} className="flex items-start gap-2.5">
                  <Check size={15} className="mt-1 shrink-0 text-[#10a37f]" />
                  <span>{pt}</span>
                </li>
              ))}
            </ul>
            <div className="mt-8">
              <Link
                href="/agents/myshell"
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#0d0d0d] transition-colors hover:bg-[#ececec]"
              >
                {t.ctaConsole}
                {ar ? <ArrowLeft size={15} /> : <ArrowUpRight size={15} />}
              </Link>
            </div>
          </div>

          <div
            className="overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d0d]"
            dir="ltr"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-[#ececec]">
                <Workflow size={14} className="text-[#b4b4b4]" /> tools/list request
              </div>
              <span className="font-mono text-[10px] text-[#8e8ea0]">
                JSON-RPC 2.0
              </span>
            </div>
            <pre className="overflow-x-auto p-5 font-mono text-xs leading-7 text-[#ececec] sm:p-6">
              {`POST /mcp
Authorization: Bearer <token-in-memory>
Content-Type: application/json

{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/list",
  "params": {}
}`}
            </pre>
            <div className="flex items-center gap-2 border-t border-white/10 px-5 py-3 text-[10px] text-[#8e8ea0]">
              <LockKeyhole size={12} className="text-[#b4b4b4]" />
              Server verifies token signature, scope, and device grant on every call.
            </div>
          </div>
        </div>
      </section>

      <MarketingFooter locale={locale} />
    </main>
  );
}

export default function MarketingMcpPage({
  searchParams,
}: {
  searchParams: MarketingSearchParams;
}) {
  return (
    <Suspense fallback={<MarketingSuspenseFallback />}>
      <McpContent searchParams={searchParams} />
    </Suspense>
  );
}
