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
import {
  MarketingBackground,
  MarketingFooter,
  MarketingHeader,
  MarketingSuspenseFallback,
} from "@/components/marketing-chrome";

export const metadata: Metadata = {
  title: "Security — Momken Terminal",
  description:
    "How Momken Terminal protects remote hosts with strict SSH host-key verification, encrypted secrets, webhook SSRF blocking, validated Nginx snippets, and scoped MCP approvals.",
  alternates: { canonical: "/marketing/security" },
};

const copy = {
  en: {
    eyebrow: "SECURITY ARCHITECTURE",
    title: "Fail closed,",
    accent: "keep secrets hidden.",
    intro:
      "Every channel in Momken Terminal — SSH, outbound Agent, remote files, Proxy Hub, webhooks, and MCP — enforces explicit boundaries on the server side.",
    ctaStart: "Create your account",
    ctaMcp: "Review MCP & OAuth2",
    pillars: [
      {
        icon: KeyRound,
        title: "Strict SSH Host-Key Verification",
        desc: "Unknown or changed host keys are blocked rather than silently accepted. Private keys and credentials are encrypted at rest and never returned to the browser.",
      },
      {
        icon: LockKeyhole,
        title: "Encrypted & Masked Webhook Secrets",
        desc: "Webhook signing secrets are encrypted at rest with an authenticated cipher. The raw secret is shown once upon creation and masked in list, get, and update responses.",
      },
      {
        icon: Ban,
        title: "Webhook SSRF & Private IP Blocking",
        desc: "Outbound webhook URLs reject credentials, localhost, internal suffixes, loopback, RFC 1918 private networks, link-local, metadata endpoints, and IPv4-mapped IPv6 addresses both statically and after DNS resolution.",
      },
      {
        icon: FileCheck2,
        title: "Safe Nginx Snippet Generation",
        desc: "Proxy Hub validates domains, upstream hosts, integer ports, and body size limits against strict patterns before rendering copyable configs — preventing directive injection.",
      },
      {
        icon: ShieldCheck,
        title: "Scoped MCP & Explicit Approvals",
        desc: "AI clients authenticate through OAuth2 PKCE S256 with resource binding and least-privilege read/write/exec scopes. Sensitive operations can pause for manual approval.",
      },
      {
        icon: UserCheck,
        title: "Personal Ownership & Audit Records",
        desc: "Devices, keys, files, and download links are bound to the owning account with single-use expiring tokens and non-sensitive audit entries.",
      },
    ],
    principlesTitle: "Non-negotiable defaults",
    principles: [
      "No raw passwords, private keys, or webhook secrets in list API responses",
      "No tokens stored in browser URLs or localStorage inside the MCP test console",
      "Redirects disabled on outbound webhook dispatches to avoid bypasses",
      "Canonicalized remote file paths preventing traversal and unsafe symlinks",
      "Explicit loading, empty, and error states — never fabricated infrastructure metrics",
    ],
  },
  ar: {
    eyebrow: "معمارية الأمان",
    title: "الإغلاق الآمن أولاً،",
    accent: "وإخفاء الأسرار دائماً.",
    intro:
      "كل قناة في Momken Terminal — SSH وAgent الصادر والملفات البعيدة وProxy Hub وWebhooks وMCP — تفرض حدود تحقق صريحة على مستوى الخادم.",
    ctaStart: "أنشئ حسابك",
    ctaMcp: "راجع MCP وOAuth2",
    pillars: [
      {
        icon: KeyRound,
        title: "تحقق صارم من مفاتيح مضيف SSH",
        desc: "تُحظر المفاتيح غير المعروفة أو المتغيرة بدلاً من قبولها تلقائياً. تُشفّر المفاتيح الخاصة وبيانات الاعتماد ولا تُرسل إلى المتصفح أبداً.",
      },
      {
        icon: LockKeyhole,
        title: "تشفير وإخفاء أسرار Webhook",
        desc: "تُشفّر أسرار التوقيع عند التخزين. يُعرض السر الخام مرة واحدة فقط عند الإنشاء ويُخفى جزئياً في كل استجابات العرض والتحديث.",
      },
      {
        icon: Ban,
        title: "حماية SSRF وحظر الشبكات الخاصة",
        desc: "تُرفض روابط Webhook التي تحتوي بيانات دخول أو localhost أو نطاقات داخلية أو عناوين Loopback وRFC 1918 وLink-local والبيانات الوصفية قبل الاتصال وبعد استعلام DNS.",
      },
      {
        icon: FileCheck2,
        title: "توليد آمن لمقاطع Nginx",
        desc: "يتحقق Proxy Hub من النطاق والمضيف والمنفذ وحد حجم الطلب بأنماط صارمة قبل توليد الإعداد القابل للنسخ لمنع حقن التوجيهات.",
      },
      {
        icon: ShieldCheck,
        title: "صلاحيات MCP وموافقات صريحة",
        desc: "يتحقق عملاء الذكاء الاصطناعي عبر OAuth2 PKCE S256 بنطاقات read/write/exec محدودة. يمكن للعمليات الحساسة انتظار موافقتك اليدوية.",
      },
      {
        icon: UserCheck,
        title: "ملكية فردية وسجلات تدقيق",
        desc: "الأجهزة والمفاتيح والملفات وروابط التنزيل مرتبطة بحساب المالك مع رموز تنتهي صلاحيتها وتُستخدم لمرة واحدة وسجلات تدقيق بدون أسرار.",
      },
    ],
    principlesTitle: "قواعد افتراضية لا يُساوم عليها",
    principles: [
      "لا كلمات مرور أو مفاتيح خاصة أو أسرار Webhook في استجابات القوائم",
      "لا حفظ للرموز في الروابط أو localStorage داخل لوحة اختبار MCP",
      "تعطيل إعادة التوجيه في طلبات Webhook لمنع تجاوز فحص العناوين",
      "توحيد المسارات البعيدة لمنع اجتياز المجلدات والروابط الرمزية غير الآمنة",
      "حالات تحميل وفراغ وخطأ صريحة — بدون أي بيانات بنية تحتية مصطنعة",
    ],
  },
} as const;

async function SecurityContent({ searchParams }: { searchParams: MarketingSearchParams }) {
  const locale = await resolveMarketingLocale(searchParams);
  const ar = locale === "ar";
  const t = copy[locale];

  return (
    <main
      dir={ar ? "rtl" : "ltr"}
      lang={locale}
      className="min-h-screen overflow-x-clip bg-[#0a0f1c] text-slate-50 selection:bg-blue-500/30"
    >
      <MarketingBackground />
      <MarketingHeader locale={locale} basePath="/marketing/security" />

      <section className="relative z-10 mx-auto max-w-7xl px-4 pb-16 pt-14 sm:px-8 sm:pt-20">
        <div className="mb-6 inline-flex items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-[11px] font-semibold tracking-[.12em] text-sky-300">
          <ShieldCheck size={13} />
          {t.eyebrow}
        </div>
        <h1 className="max-w-3xl text-[clamp(2.2rem,5.2vw,4.2rem)] font-semibold leading-[1.08] tracking-tight">
          {t.title}
          <span className="block text-sky-400">{t.accent}</span>
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-8 text-slate-300 sm:text-lg">{t.intro}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/register"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#2563eb] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition-colors hover:bg-[#1d4ed8]"
          >
            {t.ctaStart}
            {ar ? <ArrowLeft size={15} /> : <ArrowUpRight size={15} />}
          </Link>
          <Link
            href={`/marketing/mcp?lang=${locale}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-5 py-3 text-sm font-semibold text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800"
          >
            {t.ctaMcp}
          </Link>
        </div>
      </section>

      <section className="relative z-10 border-y border-slate-800/90 bg-[#0f172a] py-16 sm:py-24">
        <div className="mx-auto grid max-w-7xl gap-4 px-4 sm:grid-cols-2 sm:px-8 lg:grid-cols-3">
          {t.pillars.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <article
                key={pillar.title}
                className="rounded-2xl border border-slate-800 bg-[#0a0f1c] p-6"
              >
                <span className="mb-6 grid size-11 place-items-center rounded-xl border border-blue-500/25 bg-blue-500/10 text-sky-400">
                  <Icon size={20} />
                </span>
                <h2 className="text-lg font-semibold text-white">{pillar.title}</h2>
                <p className="mt-3 text-sm leading-7 text-slate-400">{pillar.desc}</p>
              </article>
            );
          })}
        </div>
      </section>

      <section className="relative z-10 py-16 sm:py-24">
        <div className="mx-auto max-w-4xl px-4 sm:px-8">
          <div className="rounded-2xl border border-slate-800 bg-[#0f172a]/85 p-6 sm:p-10">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              {t.principlesTitle}
            </h2>
            <ul className="mt-6 space-y-4">
              {t.principles.map((item) => (
                <li key={item} className="flex items-start gap-3 text-sm leading-7 text-slate-300">
                  <span className="mt-1.5 grid size-5 shrink-0 place-items-center rounded-md bg-emerald-500/15 text-emerald-400">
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
