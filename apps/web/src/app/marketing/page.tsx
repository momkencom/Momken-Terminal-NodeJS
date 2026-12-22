import type { Metadata } from "next";
import { Suspense } from "react";
import { resolveMarketingLocale, type MarketingSearchParams } from "@/lib/marketing-locale";
import Link from "next/link";
import {
  Activity, ArrowDown, ArrowLeft, ArrowUpRight, BellRing, Bot, Check, ChevronDown,
  Command, GitBranch, LockKeyhole, Network, Radio,
  Server, ShieldCheck, Terminal, Workflow,
} from "lucide-react";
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
    title: "Your infrastructure, within reach",
    description: "A self-hosted workspace for outbound Linux devices, fleet telemetry, webhook alerts, background jobs, and AI agents through MCP.",
    alternates: { canonical: "/marketing" },
    openGraph: { title: appConfig.name, description: "One workspace for your fleet, monitoring, alerts, and AI agents.", type: "website" },
  };
}

const contentByLocale = {
  en: {
    eyebrow: "YOUR INFRASTRUCTURE. YOUR RULES.",
    title: "Every server,",
    accent: "one clear view.",
    intro: "A self-hosted workspace to enroll your Linux devices, monitor fleet telemetry, run bounded background jobs, receive alerts, and give AI agents scoped access.",
    start: "Get started", explore: "Explore the workspace", login: "Sign in",
    note: ["Self-hosted", "Outbound Agent", "MCP ready"],
    platform: "A better way to operate",
    platformText: "The tools you need to observe and control remote infrastructure, brought together without hiding the details.",
    seeAllFeatures: "Explore all features",
    how: "One device. Outbound trust.",
    howText: "Enroll an outbound Linux Connector Agent without opening inbound SSH ports. Every command, telemetry sample, and MCP action shares one device identity.",
    security: "Control stays with you.",
    securityText: "Your infrastructure is yours. Momken Terminal is designed around explicit trust, personal ownership, and bounded operations.",
    securityLink: "Read security architecture",
    mcp: "Bring your AI tools closer to the machine.",
    mcpText: "Connect an MCP-compatible assistant to discover devices and perform approved operations through the same policy boundary, or test tools live in the MyShell console.",
    mcpLink: "View MCP & OAuth2 guide",
    faq: "Questions, answered.",
    cta: "Make remote operations effortless.",
    ctaText: "Bring your fleet, monitoring, jobs, alerts, and AI workflows into one focused workspace.",
    create: "Sign in to workspace",
    features: [
      ["Devices", "Manage infrastructure via outbound Connector Agent with real-time CPU/memory charts and health.", Server],
      ["Device Control", "Inspect live systemd services, processes, and bounded host diagnostics over the Agent channel.", Terminal],
      ["Fleet & Alerts", "Fleet-wide CPU, memory, and disk telemetry with one-click alert resolution and CSV export.", BellRing],
      ["Unified MCP Gateway", "Single /mcp control plane routing AI agents across upstream servers with OAuth2 and tool testing.", Bot],
      ["Background Jobs", "Execute bounded remote tasks with encrypted vault secret injection and audit tracking.", Activity],
      ["Encrypted Secrets", "Store tokens, API keys, and environment presets securely inside the workspace vault.", LockKeyhole],
    ] as const,
    steps: [
      ["01", "Enroll a device", "Install the outbound Connector Agent on any Linux host using a short-lived enrollment code."],
      ["02", "Monitor & automate", "Track live CPU, memory, and disk metrics, define alert thresholds, and schedule bounded jobs."],
      ["03", "Connect AI safely", "Give MCP assistants scoped read or execution permissions with full audit logging."],
    ],
    safeguards: [
      "Outbound Agent enrollment with short-lived single-use codes",
      "Encrypted credentials, vault secrets, and webhook signing keys",
      "Webhook SSRF blocking for private, loopback, and metadata IPs",
      "Bounded host diagnostics and systemd service allowlists",
      "Scoped MCP tools, OAuth2 PKCE S256, and explicit approvals",
    ],
    faqs: [
      ["Is Momken Terminal self-hosted?", "Yes. You run the web application, API, and database in infrastructure you control."],
      ["Do I need to open inbound SSH ports?", "No. The Linux Connector Agent initiates an outbound connection back to your Momken Terminal instance."],
      ["Can an AI assistant run commands on my servers?", "MCP tools are scoped to your devices and permissions. Sensitive operations can require your explicit approval."],
      ["Does it support Arabic?", "Yes. The product is designed for Arabic and English, including RTL and LTR layouts."],
      ["Is this a team workspace?", "Momken Terminal is currently designed for individual account ownership. Organizations and shared workspaces are not part of this release."],
    ],
  },
  ar: {
    eyebrow: "بنيتك التحتية. وقواعدك أنت.",
    title: "كل خوادمك،",
    accent: "في مساحة واحدة.",
    intro: "مساحة عمل تستضيفها بنفسك لربط أجهزتك عبر عميل Linux الصادر، ومراقبة أداء الأسطول، وتشغيل المهام المجدولة، واستقبال التنبيهات، ومنح وكلاء الذكاء الاصطناعي صلاحيات محددة.",
    start: "ابدأ الآن", explore: "اكتشف مساحة العمل", login: "تسجيل الدخول",
    note: ["استضافة ذاتية", "عميل صادر", "جاهز لـ MCP"],
    platform: "طريقة أوضح لإدارة بنيتك التحتية",
    platformText: "الأدوات التي تحتاجها لمراقبة الخوادم البعيدة وتشغيل مهامها، في مكان واحد دون إخفاء التفاصيل المهمة.",
    seeAllFeatures: "استعرض كل الميزات",
    how: "جهاز واحد. اتصال صادر آمن.",
    howText: "ثبّت عميل Connector Agent على خوادم Linux دون فتح منافذ SSH واردة. كل القياسات والأوامر وعمليات MCP تتبع هوية الجهاز نفسها.",
    security: "التحكم يبقى بيدك.",
    securityText: "بنيتك التحتية ملكك. صُمّم Momken Terminal حول الثقة الصريحة والملكية الفردية والعمليات محدودة الصلاحيات.",
    securityLink: "اقرأ تفاصيل الأمان",
    mcp: "قرّب وكلاء الذكاء الاصطناعي من أجهزتك.",
    mcpText: "اربط مساعداً يدعم MCP لاستكشاف أجهزتك وتنفيذ العمليات المسموح بها ضمن حدود السياسات نفسها، أو اختبر الأدوات مباشرة عبر لوحة MyShell.",
    mcpLink: "استعرض دليل MCP وOAuth2",
    faq: "إجابات عن الأسئلة الشائعة.",
    cta: "اجعل إدارة أسطولك أبسط.",
    ctaText: "اجمع أجهزتك والمراقبة والتنبيهات والمهام وسير عمل الذكاء الاصطناعي في مساحة عمل واحدة.",
    create: "تسجيل الدخول إلى مساحة العمل",
    features: [
      ["الأجهزة", "إدارة البنية التحتية عبر Connector Agent مع رسوم بيانية فورية للمعالج والذاكرة.", Server],
      ["التحكم في الجهاز", "فحص خدمات systemd والعمليات وتشخيص الخادم ضمن صلاحيات محددة عبر العميل.", Terminal],
      ["الأسطول والتنبيهات", "مراقبة شاملة للأسطول مع حل التنبيهات بنقرة واحدة وتصدير التقارير بصيغة CSV.", BellRing],
      ["بوابة MCP الموحدة", "نقطة تحكم موحدة /mcp لتوجيه وكلاء الذكاء الاصطناعي مع تفويض OAuth2 واختبار الأدوات.", Bot],
      ["المهام الخلفية", "تشغيل مهام عن بُعد مع حقن الأسرار المشفرة ومتابعة سجلات التدقيق والتنفيذ.", Activity],
      ["خزينة الأسرار", "حفظ الرموز ومفاتيح API ومتغيرات البيئة مشفرة داخل مساحة العمل.", LockKeyhole],
    ] as const,
    steps: [
      ["٠١", "سجّل جهازاً", "ثبّت عميل Connector Agent الصادر على خادم Linux باستخدام رمز تسجيل مؤقت."],
      ["٠٢", "راقب وأتمت", "تابع مقاييس المعالج والذاكرة والقرص وحدّد عتبات التنبيه والمهام المجدولة."],
      ["٠٣", "اربط الذكاء الاصطناعي بأمان", "امنح مساعدي MCP صلاحيات قراءة أو تنفيذ محددة مع تسجيل تدقيقي كامل."],
    ],
    safeguards: [
      "تسجيل عميل صادر برموز مؤقتة تستخدم لمرة واحدة",
      "تشفير بيانات الاعتماد والأسرار ومفاتيح توقيع Webhooks",
      "حماية SSRF بحظر العناوين الخاصة والمحلية وعناوين البيانات الوصفية",
      "تشخيص محدد النطاق والتحكم المقيد بخدمات systemd",
      "أدوات MCP محددة النطاق وOAuth2 PKCE S256 وموافقات صريحة",
    ],
    faqs: [
      ["هل Momken Terminal مستضاف ذاتياً؟", "نعم. تشغّل تطبيق الويب وواجهة API وقاعدة البيانات على البنية التحتية التي تتحكم بها."],
      ["هل أحتاج إلى فتح منافذ SSH واردة؟", "لا. يبدأ عميل Connector Agent اتصالاً صادراً آمناً نحو مثيل Momken Terminal الخاص بك."],
      ["هل يستطيع مساعد الذكاء الاصطناعي تنفيذ أوامر على خوادمي؟", "تُقيّد أدوات MCP بالأجهزة والصلاحيات الممنوحة لك، ويمكن أن تتطلب العمليات الحساسة موافقتك الصريحة."],
      ["هل يدعم اللغة العربية؟", "نعم. صُمم المنتج للعربية والإنجليزية مع دعم اتجاهي RTL وLTR."],
      ["هل هو مساحة عمل للفرق؟", "Momken Terminal مصمم حالياً لملكية الحساب الفردي. المؤسسات ومساحات العمل المشتركة ليست ضمن هذا الإصدار."],
    ],
  },
} as const;

function ProductPreview({ ar, brandLabel }: { ar: boolean; brandLabel: string }) {
  const nav = [[Server, ar ? "الأسطول" : "Fleet"], [Terminal, ar ? "الأجهزة" : "Devices"], [BellRing, ar ? "التنبيهات" : "Alerts"], [Bot, "AI / MCP"]] as const;
  const stats = [[ar ? "الأجهزة" : "Devices", "08", ar ? "مسجلة" : "registered"], [ar ? "متصلة" : "Online", "06", ar ? "قنوات نشطة" : "active agents"], [ar ? "مهام نشطة" : "Active jobs", "03", ar ? "قيد التنفيذ" : "running now"], [ar ? "عمليات MCP" : "MCP operations", "12", ar ? "هذا الأسبوع" : "this week"]];
  return <div className="relative mx-auto w-full max-w-[650px]">
    <div className="absolute -inset-8 rounded-[36px] bg-white/5 blur-3xl" />
    <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#171717] shadow-[0_32px_100px_rgba(0,0,0,0.6)]">
      <div className="flex items-center justify-between border-b border-white/10 bg-[#212121] px-4 py-3">
        <div className="flex gap-2"><i className="size-2.5 rounded-full bg-white/20" /><i className="size-2.5 rounded-full bg-white/20" /><i className="size-2.5 rounded-full bg-white/20" /></div>
        <span className="font-mono text-[10px] tracking-wide text-[#b4b4b4]">{brandLabel}</span>
        <span className="flex items-center gap-1.5 text-[10px] font-medium text-[#ececec]"><i className="size-1.5 rounded-full bg-[#10a37f]" />{ar ? "معاينة" : "DEMO VIEW"}</span>
      </div>
      <div className="grid grid-cols-[120px_1fr] sm:grid-cols-[176px_1fr]">
        <aside className="border-e border-white/10 bg-[#171717] p-3 sm:p-4">
          <div className="mb-5 flex items-center gap-2 text-[10px] font-semibold text-[#8e8ea0]"><Command size={12} /> WORKSPACE</div>
          {nav.map(([Icon, label], i) => <div key={label} className={"mb-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-[10px] sm:text-[11px] " + (i === 0 ? "bg-[#2f2f2f] font-medium text-white" : "text-[#b4b4b4]")}><Icon size={13} />{label}</div>)}
          <div className="mt-7 border-t border-white/10 pt-4"><div className="mb-3 text-[9px] uppercase tracking-[.16em] text-[#8e8ea0]">{ar ? "أجهزتك" : "YOUR DEVICES"}</div><div className="mb-3 flex items-center gap-2 text-[10px] text-[#ececec]"><i className="size-1.5 rounded-full bg-[#10a37f]" /> example-node-01</div><div className="flex items-center gap-2 text-[10px] text-[#b4b4b4]"><i className="size-1.5 rounded-full bg-[#8e8ea0]" /> staging-box</div></div>
        </aside>
        <div className="min-w-0 bg-[#212121] p-3 sm:p-6">
          <div className="mb-5 flex items-start justify-between gap-2"><div><div className="text-[10px] text-[#8e8ea0]">{ar ? "مساحة العمل / الأجهزة" : "WORKSPACE / DEVICES"}</div><div className="mt-1 text-base font-semibold text-white">{ar ? "نظرة عامة" : "Overview"}</div></div><span className="rounded-full border border-white/12 bg-white/6 px-2.5 py-1 text-[9px] font-medium text-[#ececec]">AGENT + MCP</span></div>
          <div className="grid grid-cols-2 gap-2 sm:gap-3">{stats.map(([label, value, sub]) => <div key={label} className="rounded-xl border border-white/10 bg-[#272727] p-3"><div className="text-[9px] text-[#b4b4b4]">{label}</div><div className="mt-1 text-xl font-semibold tabular-nums text-white">{value}</div><div className="text-[9px] text-[#8e8ea0]">{sub}</div></div>)}</div>
          <div className="mt-4 rounded-xl border border-white/10 bg-[#0d0d0d] p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between"><span className="text-[10px] text-[#8e8ea0]">{ar ? "معاينة فحص الجهاز" : "DEVICE DIAGNOSTICS"}</span><span className="text-[9px] font-medium text-[#10a37f]">AGENT · EXAMPLE</span></div>
            <div className="space-y-2 font-mono text-[9px] leading-relaxed sm:text-[11px]" dir="ltr"><div className="text-[#8e8ea0]">example-node-01 <span className="text-[#ececec]">· ubuntu 24.04</span></div><div><span className="text-[#10a37f]">cpu</span> <span className="text-[#ececec]">14.2% · 4 vCPU</span></div><div className="text-[#b4b4b4]">memory 3.8 GB / 8.0 GB · load 0.42</div><div><span className="text-[#10a37f]">systemd</span> <span className="text-[#ececec]">nginx.service active (running)</span></div><div className="text-[#b4b4b4]">uptime 18 days · agent v2.4.0</div></div>
          </div>
          <div className="mt-3 flex items-center gap-2 text-[9px] text-[#8e8ea0]"><ShieldCheck size={12} className="text-[#10a37f]" />{ar ? "بيانات تجريبية · معاينة توضيحية للواجهة" : "SAMPLE DATA · ILLUSTRATIVE INTERFACE"}</div>
        </div>
      </div>
    </div>
    <div className="absolute -bottom-5 -start-3 hidden items-center gap-2.5 rounded-2xl border border-white/10 bg-[#171717] px-4 py-3 shadow-xl sm:flex"><span className="grid size-8 place-items-center rounded-xl bg-white/8 text-[#ececec]"><Radio size={16} /></span><span><b className="block text-[10px] text-white">Sample device</b><small className="text-[9px] text-[#8e8ea0]">example-node-01</small></span></div>
  </div>;
}

async function MarketingContent({ searchParams }: { searchParams: MarketingSearchParams }) {
  const locale = await resolveMarketingLocale(searchParams);
  const ar = locale === "ar";
  const t = contentByLocale[locale];
  const appConfig = readServerAppConfig();
  const brandLabel = appConfig.name.toUpperCase();
  const hasPublicOrigin = Boolean(appConfig.mcpPublicOrigin);
  const previewEndpoint = hasPublicOrigin ? `${appConfig.mcpPublicOrigin}/mcp` : "https://your-host/mcp";
  return <main dir={ar ? "rtl" : "ltr"} lang={locale} className="min-h-screen overflow-x-clip bg-[#0d0d0d] text-[#ececec] selection:bg-white/20">
    <MarketingBackground />
    <MarketingHeader locale={locale} basePath="/marketing" />

    <section className="relative z-10 mx-auto grid max-w-7xl items-center gap-12 px-4 pb-20 pt-14 sm:px-8 sm:pt-20 lg:grid-cols-[.92fr_1.08fr] lg:gap-10 lg:pb-28 lg:pt-24">
      <div><div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/5 px-3.5 py-1.5 text-[11px] font-medium tracking-[.1em] text-[#b4b4b4]">{t.eyebrow}</div>
        <h1 className="max-w-xl text-[clamp(2.5rem,5.5vw,4.75rem)] font-semibold leading-[1.06] tracking-tight text-white">{t.title}<span className="block text-[#8e8ea0]">{t.accent}</span></h1>
        <p className="mt-6 max-w-lg text-base leading-8 text-[#b4b4b4] sm:text-lg">{t.intro}</p>
        <div className="mt-8 flex flex-wrap items-center gap-3"><Link href="/login" className="inline-flex min-h-11 items-center gap-2.5 rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#0d0d0d] transition-colors hover:bg-[#ececec]">{t.start}{ar ? <ArrowLeft size={16} /> : <ArrowUpRight size={16} />}</Link><a href="#platform" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 bg-transparent px-6 py-3 text-sm font-medium text-[#ececec] transition-colors hover:bg-white/8">{t.explore}<ArrowDown size={15} /></a></div>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#8e8ea0]"><span className="flex items-center gap-2"><LockKeyhole size={14} className="text-[#ececec]" />{t.note[0]}</span><span className="flex items-center gap-2"><Network size={14} className="text-[#ececec]" />{t.note[1]}</span><span className="flex items-center gap-2"><Bot size={14} className="text-[#ececec]" />{t.note[2]}</span></div>
      </div><ProductPreview ar={ar} brandLabel={brandLabel} />
    </section>

    <section id="platform" className="relative z-10 border-y border-white/10 bg-[#171717] py-20 sm:py-24"><div className="mx-auto max-w-7xl px-4 sm:px-8">
      <div className="mb-12 flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl"><div className="mb-3 text-[11px] font-medium tracking-[.16em] text-[#8e8ea0]">01 / PLATFORM</div><h2 className="text-3xl font-semibold tracking-tight text-white sm:text-5xl">{t.platform}</h2><p className="mt-4 text-base leading-8 text-[#b4b4b4]">{t.platformText}</p></div>
        <Link href={`/marketing/features?lang=${locale}`} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-white/10">{t.seeAllFeatures}{ar ? <ArrowLeft size={14} /> : <ArrowUpRight size={14} />}</Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{t.features.map(([title, description, Icon], i) => <article key={title} className="group rounded-2xl border border-white/10 bg-[#212121] p-6 transition-colors hover:border-white/25"><div className="mb-7 flex items-center justify-between"><span className="grid size-11 place-items-center rounded-xl border border-white/10 bg-white/5 text-[#ececec]"><Icon size={19} /></span><span className="font-mono text-xs text-[#8e8ea0]">0{i + 1}</span></div><h3 className="text-lg font-semibold text-white">{title}</h3><p className="mt-3 text-sm leading-7 text-[#b4b4b4]">{description}</p></article>)}</div>
    </div></section>

    <section id="how" className="relative z-10 py-20 sm:py-24"><div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-8 lg:grid-cols-[.8fr_1.2fr] lg:gap-20">
      <div><div className="mb-3 text-[11px] font-medium tracking-[.16em] text-[#8e8ea0]">02 / CONNECTION</div><h2 className="text-3xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">{t.how}</h2><p className="mt-5 text-base leading-8 text-[#b4b4b4]">{t.howText}</p><div className="mt-8 flex items-center gap-3 text-xs text-[#8e8ea0]"><GitBranch size={15} className="text-[#ececec]" />{ar ? "قناة مرنة مع هوية موحدة للجهاز" : "Flexible channels. One device identity."}</div></div>
      <div className="space-y-3">{t.steps.map(([num, title, body]) => <div key={num} className="grid grid-cols-[48px_1fr] gap-4 rounded-2xl border border-white/10 bg-[#171717] p-5 sm:grid-cols-[64px_1fr] sm:p-7"><div className="font-mono text-xl font-semibold text-[#8e8ea0]">{num}</div><div><h3 className="text-base font-semibold text-white sm:text-lg">{title}</h3><p className="mt-2 text-sm leading-7 text-[#b4b4b4]">{body}</p></div></div>)}</div>
    </div></section>

    <section id="security" className="relative z-10 border-y border-white/10 bg-[#171717] py-20 sm:py-24"><div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-8 lg:grid-cols-2">
      <div><div className="mb-3 text-[11px] font-medium tracking-[.16em] text-[#8e8ea0]">03 / TRUST BY DESIGN</div><h2 className="max-w-lg text-3xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">{t.security}</h2><p className="mt-5 max-w-lg text-base leading-8 text-[#b4b4b4]">{replaceBrandName(t.securityText, appConfig.name)}</p><div className="mt-8 flex flex-wrap items-center gap-3"><Link href={`/marketing/security?lang=${locale}`} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-white/10"><ShieldCheck size={15} />{t.securityLink}{ar ? <ArrowLeft size={14} /> : <ArrowUpRight size={14} />}</Link></div></div>
      <div className="rounded-2xl border border-white/10 bg-[#212121] p-6 sm:p-8"><div className="mb-6 flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-white/8 text-[#ececec]"><ShieldCheck size={20} /></span><div><div className="text-sm font-semibold text-white">{ar ? "ضوابط الوصول" : "Access safeguards"}</div><div className="mt-1 text-xs text-[#8e8ea0]">{ar ? "حماية متعددة الطبقات" : "Multiple layers of protection"}</div></div></div><ul className="space-y-4">{t.safeguards.map((item) => <li key={item} className="flex items-start gap-3 text-sm text-[#ececec]"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-[#10a37f]/15 text-[#10a37f]"><Check size={12} /></span>{item}</li>)}</ul></div>
    </div></section>

    <section className="relative z-10 py-20 sm:py-24"><div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-8 lg:grid-cols-[1fr_.9fr]">
      <div><div className="mb-3 text-[11px] font-medium tracking-[.16em] text-[#8e8ea0]">04 / MCP CONNECTIVITY</div><h2 className="max-w-xl text-3xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">{t.mcp}</h2><p className="mt-5 max-w-xl text-base leading-8 text-[#b4b4b4]">{t.mcpText}</p><div className="mt-7 flex flex-wrap gap-2 text-xs text-[#8e8ea0] font-mono"><span>MCP</span><span>·</span><span>OAuth2 PKCE S256</span><span>·</span><span>Read / Write / Exec</span><span>·</span><span>Approvals</span></div><div className="mt-8"><Link href={`/marketing/mcp?lang=${locale}`} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-white/10">{t.mcpLink}{ar ? <ArrowLeft size={14} /> : <ArrowUpRight size={14} />}</Link></div></div>
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#171717]" dir="ltr"><div className="flex items-center justify-between border-b border-white/10 px-4 py-3"><div className="flex items-center gap-2 text-xs text-[#ececec]"><Workflow size={14} className="text-[#b4b4b4]" /> MCP connection</div><span className="font-mono text-[10px] text-[#8e8ea0]">STREAMABLE HTTP</span></div><div className="p-5 font-mono text-xs leading-7 sm:p-7"><div className="text-[#8e8ea0]">{"// Connect your MCP client"}</div><div className="mt-3 text-[#b4b4b4]">{"{"}</div><div className="ps-4 text-[#ececec]"><span className="text-[#10a37f]">&quot;server&quot;</span>: &quot;{appConfig.name}&quot;,</div><div className="ps-4 text-[#ececec]"><span className="text-[#10a37f]">&quot;transport&quot;</span>: &quot;streamable-http&quot;,</div><div className="ps-4 break-all text-[#ececec]"><span className="text-[#10a37f]">&quot;endpoint&quot;</span>: &quot;{previewEndpoint}&quot;</div><div className="text-[#b4b4b4]">{"}"}</div><div className="mt-5 flex items-center gap-2 border-t border-white/10 pt-4 text-[10px] text-[#8e8ea0]"><LockKeyhole size={12} className="text-[#b4b4b4]" />{hasPublicOrigin ? (ar ? "نقطة النهاية المهيأة في متغيرات البيئة" : "Configured endpoint from your deployment environment") : (ar ? "الرابط توضيحي — استخدم نطاق خادمك" : "Illustrative endpoint — use your own host domain")}</div></div></div>
    </div></section>

    <section id="faq" className="relative z-10 border-t border-white/10 bg-[#171717] py-20 sm:py-24"><div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-8 lg:grid-cols-[.7fr_1.3fr]"><div><div className="mb-3 text-[11px] font-medium tracking-[.16em] text-[#8e8ea0]">05 / FAQ</div><h2 className="text-3xl font-semibold tracking-tight text-white sm:text-5xl">{t.faq}</h2></div><div className="divide-y divide-white/10 border-y border-white/10">{t.faqs.map(([q, a], i) => { const fq = replaceBrandName(q, appConfig.name); const fa = replaceBrandName(a, appConfig.name); return <details key={fq} className="group py-5" open={i === 0}><summary className="flex cursor-pointer list-none items-center justify-between gap-5 text-sm font-semibold text-white marker:hidden [&::-webkit-details-marker]:hidden"><span>{fq}</span><ChevronDown size={17} className="shrink-0 text-[#b4b4b4] transition group-open:rotate-180" /></summary><p className="max-w-2xl pt-4 text-sm leading-7 text-[#b4b4b4]">{fa}</p></details>; })}</div></div></section>

    <section className="relative z-10 px-4 py-16 sm:px-8 sm:py-24"><div className="relative mx-auto max-w-7xl overflow-hidden rounded-3xl border border-white/12 bg-[#171717] px-6 py-12 text-white sm:px-14 sm:py-16"><div className="relative max-w-2xl"><div className="mb-3 text-[11px] font-medium tracking-[.16em] text-[#8e8ea0]">{brandLabel}</div><h2 className="text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{t.cta}</h2><p className="mt-4 max-w-xl text-sm leading-7 text-[#b4b4b4] sm:text-base">{t.ctaText}</p><div className="mt-8 flex flex-wrap gap-3"><Link href="/login" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#0d0d0d] transition-colors hover:bg-[#ececec]">{t.create}{ar ? <ArrowLeft size={15} /> : <ArrowUpRight size={15} />}</Link><Link href="/login" className="inline-flex min-h-11 items-center rounded-full border border-white/20 px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-white/10">{t.login}</Link></div></div></div></section>

    <MarketingFooter locale={locale} />
  </main>;
}

export default function MarketingPage({ searchParams }: { searchParams: MarketingSearchParams }) {
  return (
    <Suspense fallback={<MarketingSuspenseFallback />}>
      <MarketingContent searchParams={searchParams} />
    </Suspense>
  );
}
