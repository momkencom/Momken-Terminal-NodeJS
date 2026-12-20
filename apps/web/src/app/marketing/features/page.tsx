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
  FolderOpen,
  LayoutGrid,
  Network,
  Server,
  Terminal,
} from "lucide-react";
import { resolveMarketingLocale, type MarketingSearchParams } from "@/lib/marketing-locale";
import {
  MarketingBackground,
  MarketingFooter,
  MarketingHeader,
  MarketingSuspenseFallback,
} from "@/components/marketing-chrome";

export const metadata: Metadata = {
  title: "Features — Momken Terminal",
  description:
    "Explore Devices, Terminal, Remote Files Manager, Fleet Overview, Alerts Center, Unified MCP Gateway, Background Jobs, and Webhook alerts.",
  alternates: { canonical: "/marketing/features" },
};

const copy = {
  en: {
    eyebrow: "PLATFORM CAPABILITIES",
    title: "Built for real server work,",
    accent: "not just dashboards.",
    intro:
      "Every capability in Momken Terminal lives in a focused, responsive workspace route supporting Arabic RTL and English LTR.",
    ctaStart: "Create your account",
    ctaMcp: "Explore MCP & OAuth2",
    sections: [
      {
        code: "01",
        icon: Server,
        title: "Devices & Real-Time Overview",
        desc: "Unify outbound Linux Agent and SSH connections under one device identity with live CPU and memory usage charts powered by Recharts.",
        bullets: [
          "Single device record for Agent and SSH fallback channels",
          "Live CPU and memory charts with empty/error states",
          "Host diagnostics, disk usage, and uptime snapshots",
        ],
      },
      {
        code: "02",
        icon: Terminal,
        title: "First-Class Multi-Tab Terminal",
        desc: "Dedicated /terminal route inside the sidebar navigation with persistent tabs, fullscreen toggle, reconnect handling, and port forwarding.",
        bullets: [
          "Embedded workspace layout with one-click fullscreen mode",
          "Multiple concurrent tabs across connected hosts",
          "Session history and quick switch between devices",
        ],
      },
      {
        code: "03",
        icon: FolderOpen,
        title: "Full Files Manager & Code Editor",
        desc: "Browse remote directories cleanly, upload and download securely, and edit config or source files with version checks and backups.",
        bullets: [
          "Tree navigation, search, breadcrumb bar, and file preview",
          "Inline editing with safe atomic write and checksum verification",
          "Path canonicalization and symlink safety enforced server-side",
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
    matrixSub: "Each operational domain gets its own fast page in the workspace sidebar.",
    routes: [
      ["/devices", "Device inventory, live CPU & memory charts, Agent health", Cpu],
      ["/terminal", "Interactive multi-tab terminal over outbound Agent", Terminal],
      ["/files", "Remote file manager, transfer, and inline editor", FolderOpen],
      ["/operations/fleet", "Fleet-wide CPU, memory, disk, and active resource alerts", LayoutGrid],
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
    ctaStart: "أنشئ حسابك",
    ctaMcp: "استعرض MCP وOAuth2",
    sections: [
      {
        code: "01",
        icon: Server,
        title: "الأجهزة والنظرة العامة الفورية",
        desc: "اجمع اتصالات Agent الصادر وSSH تحت هوية جهاز واحدة مع رسوم بيانية حية لاستهلاك المعالج والذاكرة عبر Recharts.",
        bullets: [
          "سجل جهاز واحد لقناة Agent وقناة SSH الاحتياطية",
          "رسوم بيانية للمعالج والذاكرة مع حالات فراغ وخطأ صريحة",
          "تشخيصات المضيف ومساحة القرص ومدة التشغيل",
        ],
      },
      {
        code: "02",
        icon: Terminal,
        title: "طرفية مستقلة متعددة التبويبات",
        desc: "مسار /terminal مخصص في القائمة الجانبية مع تبويبات متعددة وزر ملء الشاشة وإعادة الاتصال وتحويل المنافذ.",
        bullets: [
          "عرض مدمج داخل مساحة العمل مع التبديل لوضع ملء الشاشة",
          "جلسات متزامنة عبر عدة أجهزة متصلة",
          "سجل للجلسات وتبديل سريع بين الخوادم",
        ],
      },
      {
        code: "03",
        icon: FolderOpen,
        title: "مدير ملفات متكامل ومحرر نصوص",
        desc: "تصفح المجلدات البعيدة بسلاسة، وانقل الملفات بأمان، وحرّر ملفات الإعداد والكود مع التحقق من الإصدار والنسخ الاحتياطي.",
        bullets: [
          "شجرة مجلدات وبحث وشريط مسارات ومعاينة مباشرة",
          "تحرير فوري مع كتابة ذرية والتحقق من بصمة المحتوى",
          "التحقق الصارم من المسارات والروابط الرمزية في الخادم",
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
    matrixSub: "لكل مجال تشغيلي صفحته الخاصة في القائمة الجانبية لمساحة العمل.",
    routes: [
      ["/devices", "قائمة الأجهزة ورسوم المعالج والذاكرة وحالة Connector Agent", Cpu],
      ["/terminal", "طرفية متعددة التبويبات عبر عميل Agent صادر", Terminal],
      ["/files", "مدير الملفات البعيدة والنقل والمحرر المدمج", FolderOpen],
      ["/operations/fleet", "استهلاك المعالج والذاكرة والقرص وتنبيهات الأسطول", LayoutGrid],
      ["/agents/gateway", "بوابة MCP الموحدة لتوجيه الاستدعاءات وحقن الاعتمادات", Network],
      ["/settings", "التفضيلات والاشتراكات والفوترة وإدارة تنبيهات Webhook", Activity],
    ] as const,
  },
} as const;

async function FeaturesContent({ searchParams }: { searchParams: MarketingSearchParams }) {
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
      <MarketingHeader locale={locale} basePath="/marketing/features" />

      <section className="relative z-10 mx-auto max-w-7xl px-4 pb-16 pt-14 sm:px-8 sm:pt-20">
        <div className="mb-6 inline-flex items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-[11px] font-semibold tracking-[.12em] text-sky-300">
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
          {t.sections.map((section) => {
            const Icon = section.icon;
            return (
              <article
                key={section.code}
                className="flex flex-col rounded-2xl border border-slate-800 bg-[#0a0f1c] p-6 transition-colors hover:border-blue-500/35"
              >
                <div className="mb-6 flex items-center justify-between">
                  <span className="grid size-11 place-items-center rounded-xl border border-blue-500/25 bg-blue-500/10 text-sky-400">
                    <Icon size={20} />
                  </span>
                  <span className="font-mono text-xs text-slate-500">{section.code}</span>
                </div>
                <h2 className="text-lg font-semibold text-white">{section.title}</h2>
                <p className="mt-3 text-sm leading-7 text-slate-400">{section.desc}</p>
                <ul className="mt-5 space-y-2.5 border-t border-slate-800 pt-5 text-xs text-slate-300">
                  {section.bullets.map((bullet) => (
                    <li key={bullet} className="flex items-start gap-2.5">
                      <Check size={13} className="mt-0.5 shrink-0 text-emerald-400" />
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
            <h2 className="text-2xl font-semibold tracking-tight sm:text-4xl">
              {t.matrixTitle}
            </h2>
            <p className="mt-3 text-sm leading-7 text-slate-400 sm:text-base">{t.matrixSub}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {t.routes.map(([route, summary, Icon]) => (
              <div
                key={route}
                className="flex items-start gap-4 rounded-xl border border-slate-800 bg-[#0f172a]/80 p-5"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-500/10 text-sky-400">
                  <Icon size={17} />
                </span>
                <div>
                  <div className="font-mono text-xs font-semibold text-sky-300" dir="ltr">{route}</div>
                  <p className="mt-1.5 text-xs leading-6 text-slate-400">{summary}</p>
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
