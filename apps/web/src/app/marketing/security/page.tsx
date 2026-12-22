import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Ban,
  FileCheck2,
  KeyRound,
  LockKeyhole,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { resolveMarketingLocale, type MarketingSearchParams } from "@/lib/marketing-locale";
import { readServerAppConfig, replaceBrandName } from "@/lib/app-config";
import {
  MarketingBackground,
  MarketingFooter,
  MarketingHeader,
  MarketingSuspenseFallback,
} from "@/components/marketing-chrome";

export async function generateMetadata(): Promise<Metadata> {
  const appConfig = readServerAppConfig();
  return {
    title: "Security",
    description: `How ${appConfig.name} protects infrastructure with signed Connector Agents, encrypted Vault secrets, webhook SSRF blocking, MCP Payload Firewalls, and scoped approvals.`,
    alternates: { canonical: "/marketing/security" },
  };
}

const copy = {
  en: {
    eyebrow: "SECURITY ARCHITECTURE",
    title: "Fail closed,",
    accent: "keep secrets hidden.",
    intro:
      "Every channel in Momken Terminal — outbound Connector Agents, Secrets Vault, MCP Gateway, webhooks, and OAuth2 — enforces explicit boundaries on the server side.",
    ctaStart: "Sign in to workspace",
    ctaMcp: "Review MCP & OAuth2",
    pillars: [
      {
        icon: KeyRound,
        title: "Outbound Agent Enrollment & Signed Tokens",
        desc: "Hosts connect outbound over authenticated channels using one-time enrollment tokens and server-verified credentials. Agent secrets never appear in browser responses.",
      },
      {
        icon: LockKeyhole,
        title: "Encrypted Vault & Masked Webhook Secrets",
        desc: "Secrets, OAuth client secrets, and webhook signing keys are encrypted at rest with authenticated encryption. Raw secrets are shown once on creation and masked thereafter.",
      },
      {
        icon: Ban,
        title: "Webhook & Upstream SSRF Protection",
        desc: "Outbound webhooks and MCP upstreams reject embedded credentials, localhost, loopback, RFC 1918 private networks, link-local, and metadata endpoints statically and after DNS resolution.",
      },
      {
        icon: FileCheck2,
        title: "Payload Firewall & Leak Guardrails",
        desc: "Every MCP Gateway call inspects arguments for credential leaks or internal network targets while redacting sensitive tokens from tool responses and audit logs.",
      },
      {
        icon: ShieldCheck,
        title: "Scoped MCP & Explicit Approvals",
        desc: "AI clients authenticate through OAuth2 PKCE S256 or scoped mgw_ keys with least-privilege read/write/exec scopes. Sensitive operations can pause for manual approval.",
      },
      {
        icon: UserCheck,
        title: "Tenant Ownership & Non-Sensitive Audit",
        desc: "Devices, jobs, secrets, and gateways are strictly scoped to the owning account with full server-side audit trails that never log raw credentials.",
      },
    ],
    principlesTitle: "Non-negotiable defaults",
    principles: [
      "Registration defaults to closed after initial administrator setup",
      "No raw passwords, OAuth secrets, or webhook signing keys in list API responses",
      "No tokens stored in browser URLs or localStorage inside the MCP test console",
      "Redirects disabled on outbound webhook dispatches to prevent SSRF bypasses",
      "Explicit loading, empty, and error states — never fabricated infrastructure metrics",
    ],
  },
  ar: {
    eyebrow: "معمارية الأمان",
    title: "الإغلاق الآمن أولاً،",
    accent: "وإخفاء الأسرار دائماً.",
    intro:
      "كل قناة في Momken Terminal — عميل Connector Agent الصادر وخزنة الأسرار وبوابة MCP وWebhooks وOAuth2 — تفرض حدود تحقق صريحة على مستوى الخادم.",
    ctaStart: "الدخول إلى مساحة العمل",
    ctaMcp: "راجع MCP وOAuth2",
    pillars: [
      {
        icon: KeyRound,
        title: "تسجيل Agent الصادر والرموز الموثقة",
        desc: "تتصل الأجهزة للخارج عبر قنوات مصادق عليها باستخدام رموز تسجيل لمرة واحدة واعتمادات يتحقق منها الخادم، ولا تُرسل الأسرار للمتصفح أبداً.",
      },
      {
        icon: LockKeyhole,
        title: "تشفير الخزنة وإخفاء أسرار Webhook",
        desc: "تُشفّر أسرار الخزنة ومفاتيح OAuth وأسرار توقيع Webhook عند التخزين. يُعرض السر الخام مرة واحدة عند الإنشاء ويُخفى في كل استجابات العرض.",
      },
      {
        icon: Ban,
        title: "حماية SSRF لـ Webhooks والبوابات",
        desc: "تُرفض الروابط التي تحتوي بيانات دخول أو localhost أو الشبكات الخاصة RFC 1918 أو Link-local أو عناوين البيانات الوصفية قبل الاتصال وبعد استعلام DNS.",
      },
      {
        icon: FileCheck2,
        title: "جدار حماية الحمولة ومنع التسرب",
        desc: "يفحص جدار بوابة MCP معاملات كل استدعاء لمنع تسريب الأسرار أو استهداف الشبكة الداخلية مع تنقيح الرموز الحساسة من المخرجات وسجلات التدقيق.",
      },
      {
        icon: ShieldCheck,
        title: "صلاحيات MCP وموافقات صريحة",
        desc: "يتحقق عملاء الذكاء الاصطناعي عبر OAuth2 PKCE S256 أو مفاتيح mgw_ بنطاقات read/write/exec محدودة. يمكن للعمليات الحساسة انتظار موافقتك اليدوية.",
      },
      {
        icon: UserCheck,
        title: "ملكية معزولة وسجلات تدقيق نظيفة",
        desc: "الأجهزة والمهام والأسرار والبوابات مقيدة بحساب المالك مع سجلات تدقيق كاملة لا تحفظ كلمات المرور أو الأسرار الخام.",
      },
    ],
    principlesTitle: "قواعد افتراضية لا يُساوم عليها",
    principles: [
      "إغلاق التسجيل العام افتراضياً فور إتمام إعداد المسؤول الأول",
      "لا كلمات مرور أو مفاتيح OAuth أو أسرار Webhook في استجابات القوائم",
      "لا حفظ للرموز في الروابط أو localStorage داخل لوحة اختبار MCP",
      "تعطيل إعادة التوجيه في طلبات Webhook لمنع تجاوز فحص العناوين",
      "حالات تحميل وفراغ وخطأ صريحة — بدون أي بيانات بنية تحتية مصطنعة",
    ],
  },
} as const;

async function SecurityContent({ searchParams }: { searchParams: MarketingSearchParams }) {
  const locale = await resolveMarketingLocale(searchParams);
  const ar = locale === "ar";
  const t = copy[locale];
  const appConfig = readServerAppConfig();

  return (
    <main
      dir={ar ? "rtl" : "ltr"}
      lang={locale}
      className="min-h-screen overflow-x-clip bg-[#0d0d0d] text-[#ececec] selection:bg-white/20"
    >
      <MarketingBackground />
      <MarketingHeader locale={locale} basePath="/marketing/security" />

      <section className="relative z-10 mx-auto max-w-7xl px-4 pb-16 pt-14 sm:px-8 sm:pt-20">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/5 px-3.5 py-1.5 text-[11px] font-medium tracking-[.1em] text-[#b4b4b4]">
          <ShieldCheck size={13} />
          {t.eyebrow}
        </div>
        <h1 className="max-w-3xl text-[clamp(2.2rem,5.2vw,4.2rem)] font-semibold leading-[1.08] tracking-tight text-white">
          {t.title}
          <span className="block text-[#8e8ea0]">{t.accent}</span>
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-8 text-[#b4b4b4] sm:text-lg">{replaceBrandName(t.intro, appConfig.name)}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#0d0d0d] transition-colors hover:bg-[#ececec]"
          >
            {t.ctaStart}
            {ar ? <ArrowLeft size={15} /> : <ArrowUpRight size={15} />}
          </Link>
          <Link
            href={`/marketing/mcp?lang=${locale}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 bg-transparent px-6 py-3 text-sm font-medium text-[#ececec] transition-colors hover:bg-white/8"
          >
            {t.ctaMcp}
          </Link>
        </div>
      </section>

      <section className="relative z-10 border-y border-white/10 bg-[#171717] py-16 sm:py-24">
        <div className="mx-auto grid max-w-7xl gap-4 px-4 sm:grid-cols-2 sm:px-8 lg:grid-cols-3">
          {t.pillars.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <article
                key={pillar.title}
                className="rounded-2xl border border-white/10 bg-[#212121] p-6"
              >
                <span className="mb-6 grid size-11 place-items-center rounded-xl border border-white/10 bg-white/5 text-[#ececec]">
                  <Icon size={20} />
                </span>
                <h2 className="text-lg font-semibold text-white">{pillar.title}</h2>
                <p className="mt-3 text-sm leading-7 text-[#b4b4b4]">{pillar.desc}</p>
              </article>
            );
          })}
        </div>
      </section>

      <section className="relative z-10 py-16 sm:py-24">
        <div className="mx-auto max-w-4xl px-4 sm:px-8">
          <div className="rounded-2xl border border-white/10 bg-[#171717] p-6 sm:p-10">
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {t.principlesTitle}
            </h2>
            <ul className="mt-6 space-y-4">
              {t.principles.map((item) => (
                <li key={item} className="flex items-start gap-3 text-sm leading-7 text-[#ececec]">
                  <span className="mt-1.5 grid size-5 shrink-0 place-items-center rounded-full bg-[#10a37f]/15 text-[#10a37f]">
                    <ShieldCheck size={12} />
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <MarketingFooter locale={locale} />
    </main>
  );
}

export default function MarketingSecurityPage({
  searchParams,
}: {
  searchParams: MarketingSearchParams;
}) {
  return (
    <Suspense fallback={<MarketingSuspenseFallback />}>
      <SecurityContent searchParams={searchParams} />
    </Suspense>
  );
}
