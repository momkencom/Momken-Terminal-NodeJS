import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  BellRing,
  Check,
  Cpu,
  LayoutGrid,
  LockKeyhole,
  Network,
  Server,
  Terminal,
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
  return {
    title: "Features",
    description:
      "Explore Fleet Overview, Outbound Linux Agent Devices, Device Control, Alerts Center, Unified MCP Gateway, Background Jobs, and Webhook alerts.",
    alternates: { canonical: "/marketing/features" },
  };
}

const copy = {
  en: {
    eyebrow: "PLATFORM CAPABILITIES",
    title: "Built for real server work,",
    accent: "not just dashboards.",
    intro:
      "Every capability in Momken Terminal lives in a focused, responsive workspace route supporting Arabic RTL and English LTR.",
    ctaStart: "Sign in to workspace",
    ctaMcp: "Explore MCP & OAuth2",
    sections: [
      {
        code: "01",
        icon: Server,
        title: "Devices & Real-Time Overview",
        desc: "Enroll outbound Linux Connector Agents under one device identity with live CPU and memory usage charts powered by Recharts.",
        bullets: [
          "Outbound Agent heartbeat and system metadata",
          "Live CPU and memory charts with empty/error states",
          "Host diagnostics, disk usage, and uptime snapshots",
        ],
      },
      {
        code: "02",
        icon: Terminal,
        title: "Device Control & Bounded Jobs",
        desc: "Inspect running systemd services and host diagnostics, and run bounded remote jobs over the outbound Agent channel.",
        bullets: [
          "Allowlisted systemd service actions and status views",
          "Scheduled and on-demand background job execution",
          "Audit trail tracking every command and actor",
        ],
      },
      {
        code: "03",
        icon: LockKeyhole,
        title: "Encrypted Secrets & Environment",
        desc: "Store sensitive workspace keys, environment variables, and per-host presets encrypted at rest and injected safely.",
        bullets: [
          "AES-encrypted secret vault with masked display",
          "Reusable environment variable presets across jobs",
          "No raw secret exposure in audit logs or MCP responses",
        ],
      },
      {
        code: "04",
        icon: LayoutGrid,
        title: "Fleet Overview & Active Alerts",
        desc: "Monitor your entire infrastructure fleet with aggregated CPU, memory, disk metrics, and active resource alert resolution.",
        bullets: [
          "Real-time resource utilization across all enrolled devices",
          "One-click alert acknowledgment, resolution, and CSV export",
          "Offline Agent heartbeat monitoring and connection health",
        ],
      },
      {
        code: "05",
        icon: Network,
        title: "Unified MCP Gateway & Tool Tester",
        desc: "Single control plane routing AI agents across upstream MCP servers with OAuth2 PKCE, policies, and interactive testing.",
        bullets: [
          "Single /mcp endpoint aggregating all tools and resources",
          "Automated credential injection and SSRF upstream blocking",
          "Integrated live tool tester inside the Gateway console",
        ],
      },
      {
        code: "06",
        icon: BellRing,
        title: "Webhook Alert Dispatch",
        desc: "Configure outbound webhooks in Settings to alert external systems when CPU, memory, disk, or load thresholds are exceeded.",
        bullets: [
          "Encrypted signing secrets shown once on creation and masked after",
          "Static and DNS-time SSRF protection blocking private and metadata IPs",
          "Test dispatch button and delivery log viewer for the last 30 attempts",
        ],
      },
    ],
    matrixTitle: "Dedicated routes, clear focus",
    matrixSub: "Each operational domain gets its own fast page in the consolidated workspace sidebar.",
    routes: [
      ["/", "Fleet overview home dashboard, active alerts, and onboarding checklist", LayoutGrid],
      ["/devices", "Device inventory, live CPU & memory charts, Agent health", Cpu],
      ["/operations/jobs", "Bounded background jobs and execution schedules", Terminal],
      ["/security/secrets", "Encrypted secrets vault and environment variable presets", LockKeyhole],
      ["/agents/gateway", "Unified MCP Gateway with upstream routing and auth injection", Network],
      ["/settings", "Preferences, quotas, billing, and Webhook alert endpoints", Activity],
    ] as const,
  },
  ar: {
    eyebrow: "قدرات المنصة",
    title: "صُممت للعمل الحقيقي على الخوادم،",
    accent: "وليس مجرد لوحات عرض.",
    intro:
      "كل قدرة في Momken Terminal متاحة في صفحة مستقلة وسريعة الاستجابة مع دعم كامل للعربية RTL والإنجليزية LTR.",
    ctaStart: "تسجيل الدخول إلى مساحة العمل",
    ctaMcp: "استعرض MCP وOAuth2",
    sections: [
      {
        code: "01",
        icon: Server,
        title: "الأجهزة والنظرة العامة الفورية",
        desc: "إدارة عملاء Connector Agent الصادرين تحت هوية جهاز واحدة مع رسوم بيانية حية لاستهلاك المعالج والذاكرة عبر Recharts.",
        bullets: [
          "نبضات الاتصال الصادرة ومعلومات النظام الحية",
          "رسوم بيانية للمعالج والذاكرة مع حالات فراغ وخطأ صريحة",
          "تشخيصات المضيف ومساحة القرص ومدة التشغيل",
        ],
      },
      {
        code: "02",
        icon: Terminal,
        title: "التحكم في الجهاز والمهام الخلفية",
        desc: "افحص خدمات systemd العاملة وتشخيصات المضيف، وشغّل مهاماً محدودة الصلاحيات عبر قناة Agent الصادرة.",
        bullets: [
          "التحكم المقيد بخدمات systemd المعتمدة",
          "جدولة المهام الخلفية وتنفيذها عند الطلب",
          "سجل تدقيقي يوثّق كل أمر والجهة المنفذة",
        ],
      },
      {
        code: "03",
        icon: LockKeyhole,
        title: "خزينة الأسرار ومتغيرات البيئة",
        desc: "احفظ مفاتيح مساحة العمل ومتغيرات البيئة والإعدادات لكل جهاز مشفرة بالكامل مع حقن آمن عند التنفيذ.",
        bullets: [
          "خزينة أسرار مشفرة بـ AES مع إخفاء تلقائي في القوائم",
          "إدارة متغيرات البيئة القابلة لإعادة الاستخدام",
          "حماية كاملة تمنع تسريب الأسرار في سجلات التدقيق أو MCP",
        ],
      },
      {
        code: "04",
        icon: LayoutGrid,
        title: "نظرة عامة على الأسطول ومركز التنبيهات",
        desc: "مراقبة شاملة لكل الأجهزة مع مؤشرات مجمعة للمعالج والذاكرة والقرص وإدارة فورية للتنبيهات.",
        bullets: [
          "استهلاك الموارد في الوقت الفعلي عبر كافة الأجهزة المرتبطة",
          "الإقرار بالتنبيهات وحلها وتصدير سجلات التنبيهات بصيغة CSV",
          "متابعة نبضات Connector Agent والتنبيه الفوري عند الانقطاع",
        ],
      },
      {
        code: "05",
        icon: Network,
        title: "بوابة MCP الموحدة ومختبر الأدوات",
        desc: "نقطة تحكم موحدة لتوجيه وكلاء الذكاء الاصطناعي مع OAuth2 وحقن الاعتمادات واختبار الأدوات التفاعلي.",
        bullets: [
          "نقطة نهاية موحدة /mcp تجمع كافة الأدوات والمصادر",
          "حقن تلقائي للاعتمادات وحظر هجمات SSRF على الخوادم البعيدة",
          "مختبر أدوات مباشر ومدمج داخل لوحة التحكم",
        ],
      },
      {
        code: "06",
        icon: BellRing,
        title: "نظام تنبيهات Webhook",
        desc: "أضف نقاط Webhook من الإعدادات لإرسال تنبيهات عند تجاوز حدود المعالج أو الذاكرة أو القرص أو الحمل.",
        bullets: [
          "أسرار توقيع مشفرة تظهر مرة واحدة وتُخفى في القوائم",
          "حماية SSRF ثابتة وأثناء استعلام DNS لحظر العناوين الخاصة",
          "زر اختبار فوري وسجل لآخر 30 محاولة تسليم",
        ],
      },
    ],
    matrixTitle: "صفحات مستقلة وواضحة",
    matrixSub: "لكل مجال تشغيلي صفحته الواضحة في القائمة الجانبية المبسطة.",
    routes: [
      ["/", "اللوحة الرئيسية للأسطول والتنبيهات النشطة وقائمة التهيئة", LayoutGrid],
      ["/devices", "قائمة الأجهزة ورسوم المعالج والذاكرة وحالة Connector Agent", Cpu],
      ["/operations/jobs", "المهام الخلفية المحدودة وجدولة التشغيل", Terminal],
      ["/security/secrets", "خزينة الأسرار المشفرة ومتغيرات البيئة", LockKeyhole],
      ["/agents/gateway", "بوابة MCP الموحدة لتوجيه الاستدعاءات وحقن الاعتمادات", Network],
      ["/settings", "التفضيلات والاشتراكات والفوترة وإدارة تنبيهات Webhook", Activity],
    ] as const,
  },
} as const;

async function FeaturesContent({ searchParams }: { searchParams: MarketingSearchParams }) {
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
      <MarketingHeader locale={locale} basePath="/marketing/features" />

      <section className="relative z-10 mx-auto max-w-7xl px-4 pb-16 pt-14 sm:px-8 sm:pt-20">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/5 px-3.5 py-1.5 text-[11px] font-medium tracking-[.1em] text-[#b4b4b4]">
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
          {t.sections.map((section) => {
            const Icon = section.icon;
            return (
              <article
                key={section.code}
                className="flex flex-col rounded-2xl border border-white/10 bg-[#212121] p-6 transition-colors hover:border-white/25"
              >
                <div className="mb-6 flex items-center justify-between">
                  <span className="grid size-11 place-items-center rounded-xl border border-white/10 bg-white/5 text-[#ececec]">
                    <Icon size={20} />
                  </span>
                  <span className="font-mono text-xs text-[#8e8ea0]">{section.code}</span>
                </div>
                <h2 className="text-lg font-semibold text-white">{section.title}</h2>
                <p className="mt-3 text-sm leading-7 text-[#b4b4b4]">{section.desc}</p>
                <ul className="mt-5 space-y-2.5 border-t border-white/10 pt-5 text-xs text-[#ececec]">
                  {section.bullets.map((bullet) => (
                    <li key={bullet} className="flex items-start gap-2.5">
                      <Check size={13} className="mt-0.5 shrink-0 text-[#10a37f]" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </section>

      <section className="relative z-10 py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-8">
          <div className="mb-10 max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-4xl">
              {t.matrixTitle}
            </h2>
            <p className="mt-3 text-sm leading-7 text-[#b4b4b4] sm:text-base">{t.matrixSub}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {t.routes.map(([route, summary, Icon]) => (
              <div
                key={route}
                className="flex items-start gap-4 rounded-2xl border border-white/10 bg-[#171717] p-5"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/6 text-[#ececec]">
                  <Icon size={17} />
                </span>
                <div>
                  <div className="font-mono text-xs font-semibold text-white" dir="ltr">{route}</div>
                  <p className="mt-1.5 text-xs leading-6 text-[#b4b4b4]">{summary}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <MarketingFooter locale={locale} />
    </main>
  );
}

export default function MarketingFeaturesPage({
  searchParams,
}: {
  searchParams: MarketingSearchParams;
}) {
  return (
    <Suspense fallback={<MarketingSuspenseFallback />}>
      <FeaturesContent searchParams={searchParams} />
    </Suspense>
  );
}
