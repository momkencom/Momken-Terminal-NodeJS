import type { Metadata } from "next";
import { Suspense } from "react";
import { resolveMarketingLocale, type MarketingSearchParams } from "@/lib/marketing-locale";
import Link from "next/link";
import {
  Activity, ArrowDown, ArrowLeft, ArrowUpRight, BellRing, Bot, Check, ChevronDown,
  Command, Folder, GitBranch, KeyRound, LockKeyhole, Network, Radio,
  Radar, Server, ShieldCheck, Terminal, Workflow,
} from "lucide-react";
import {
  MarketingBackground,
  MarketingFooter,
  MarketingHeader,
  MarketingSuspenseFallback,
} from "@/components/marketing-chrome";

export const metadata: Metadata = {
  title: "Momken Terminal — Your infrastructure, within reach",
  description: "A self-hosted workspace for secure remote devices, SSH terminals, SFTP files, Proxy Hub discovery, webhook alerts, and AI agents through MCP.",
  alternates: { canonical: "/marketing" },
  openGraph: { title: "Momken Terminal", description: "One workspace for your devices, terminal, files, and AI agents.", type: "website" },
};

const contentByLocale = {
  en: {
    eyebrow: "YOUR INFRASTRUCTURE. YOUR RULES.",
    title: "Every server,",
    accent: "one clear view.",
    intro: "A self-hosted workspace to connect your devices, work in a real terminal, edit remote files, discover services, receive alerts, and give AI agents scoped access.",
    start: "Get started", explore: "Explore the workspace", login: "Sign in",
    note: ["Self-hosted", "Agent + SSH", "MCP ready"],
    platform: "A better way to operate",
    platformText: "The tools you need to work on remote infrastructure, brought together without hiding the details.",
    seeAllFeatures: "Explore all features",
    how: "One device. Two ways in.",
    howText: "Connect an outbound Agent for a simple, secure path. Keep SSH as a capable fallback. Both channels belong to one device identity.",
    security: "Control stays with you.",
    securityText: "Your infrastructure is yours. Momken Terminal is designed around explicit trust, personal ownership, and bounded operations.",
    securityLink: "Read security architecture",
    mcp: "Bring your AI tools closer to the machine.",
    mcpText: "Connect an MCP-compatible assistant to discover devices and perform approved operations through the same policy boundary, or test tools live in the MyShell console.",
    mcpLink: "View MCP & OAuth2 guide",
    faq: "Questions, answered.",
    cta: "Make remote work feel local.",
    ctaText: "Bring your devices, terminal, files, and AI workflows into one focused workspace.",
    create: "Create your account",
    features: [
      ["Devices", "One inventory for Agent and SSH connections, with real-time CPU/memory charts and channel health.", Server],
      ["Terminal", "First-class multi-tab interactive sessions with reconnect, fullscreen toggle, history, and port forwarding.", Terminal],
      ["Files & Editor", "Full remote file manager with preview, transfer, text editing, version checks, and backups.", Folder],
      ["Proxy Hub & Nginx", "Auto-discover listening ports and containers on a host and generate validated Nginx proxy snippets.", Radar],
      ["Webhook Alerts", "Dispatch signed alerts on CPU, memory, disk, or load thresholds with encrypted secrets and SSRF protection.", BellRing],
      ["AI Agents & MCP", "Connect MCP clients via Streamable HTTP and OAuth2 PKCE with scoped tools, approvals, and live testing.", Bot],
      ["Service Operations", "Dedicated views for Docker containers, Linux processes, systemctl units, Nginx, and Coolify.", Activity],
      ["Keys & Host Trust", "Manage encrypted SSH keys and enforce strict host-key verification before connecting.", KeyRound],
    ] as const,
    steps: [
      ["01", "Connect a device", "Enroll the outbound Agent with a short-lived code, or add a trusted SSH connection."],
      ["02", "Choose the right channel", "Agent is preferred when it can do the job. SSH can take over when it cannot."],
      ["03", "Work with confidence", "Open a terminal, manage files, inspect health, or let an AI agent help within your rules."],
    ],
    safeguards: [
      "Strict SSH host-key verification",
      "Encrypted credentials, SSH keys, and webhook secrets",
      "Webhook SSRF blocking for private, loopback, and metadata IPs",
      "Validated Nginx snippet generation preventing directive injection",
      "Scoped MCP tools, OAuth2 PKCE S256, and explicit approvals",
    ],
    faqs: [
      ["Is Momken Terminal self-hosted?", "Yes. You run the web application, API, and database in infrastructure you control."],
      ["Do Agent and SSH create separate devices?", "No. They are two connection channels for the same device identity. Agent is preferred; SSH is the alternate channel."],
      ["Can an AI assistant run commands on my servers?", "MCP tools are scoped to your devices and permissions. Sensitive operations can require your explicit approval."],
      ["Does it support Arabic?", "Yes. The product is designed for Arabic and English, including RTL and LTR layouts."],
      ["Is this a team workspace?", "Momken Terminal is currently designed for individual account ownership. Organizations and shared workspaces are not part of this release."],
    ],
  },
  ar: {
    eyebrow: "بنيتك التحتية. وقواعدك أنت.",
    title: "كل خوادمك،",
    accent: "في مساحة واحدة.",
    intro: "مساحة عمل تستضيفها بنفسك لربط أجهزتك، واستخدام طرفية حقيقية، وتحرير الملفات البعيدة، واكتشاف الخدمات، واستقبال التنبيهات، ومنح وكلاء الذكاء الاصطناعي صلاحيات محددة.",
    start: "ابدأ الآن", explore: "اكتشف مساحة العمل", login: "تسجيل الدخول",
    note: ["استضافة ذاتية", "Agent وSSH", "جاهز لـ MCP"],
    platform: "طريقة أوضح لإدارة بنيتك التحتية",
    platformText: "الأدوات التي تحتاجها للعمل على الخوادم البعيدة، في مكان واحد دون إخفاء التفاصيل المهمة.",
    seeAllFeatures: "استعرض كل الميزات",
    how: "جهاز واحد. طريقتان للاتصال.",
    howText: "اربط Agent باتصال صادر بسيط وآمن، واحتفظ بـ SSH كمسار بديل متكامل. القناتان تتبعان هوية الجهاز نفسها.",
    security: "التحكم يبقى بيدك.",
    securityText: "بنيتك التحتية ملكك. صُمّم Momken Terminal حول الثقة الصريحة والملكية الفردية والعمليات محدودة الصلاحيات.",
    securityLink: "اقرأ تفاصيل الأمان",
    mcp: "قرّب وكلاء الذكاء الاصطناعي من أجهزتك.",
    mcpText: "اربط مساعداً يدعم MCP لاستكشاف أجهزتك وتنفيذ العمليات المسموح بها ضمن حدود السياسات نفسها، أو اختبر الأدوات مباشرة عبر لوحة MyShell.",
    mcpLink: "استعرض دليل MCP وOAuth2",
    faq: "إجابات عن الأسئلة الشائعة.",
    cta: "اجعل العمل عن بُعد أقرب.",
    ctaText: "اجمع أجهزتك والطرفية والملفات وسير عمل الذكاء الاصطناعي في مساحة عمل واحدة.",
    create: "أنشئ حسابك",
    features: [
      ["الأجهزة", "قائمة موحدة لاتصالات Agent وSSH مع رسوم بيانية فورية للمعالج والذاكرة وحالة القنوات.", Server],
      ["الطرفية", "صفحة مستقلة متعددة التبويبات مع إعادة الاتصال ووضع ملء الشاشة والسجل وتحويل المنافذ.", Terminal],
      ["الملفات والمحرر", "مدير ملفات متكامل مع المعاينة والنقل وتحرير النصوص والتحقق من الإصدارات والنسخ الاحتياطية.", Folder],
      ["Proxy Hub وNginx", "اكتشف المنافذ والحاويات النشطة تلقائياً وأنشئ إعدادات Nginx متحقق منها ضد الحقن.", Radar],
      ["تنبيهات Webhook", "أرسل تنبيهات موقعة عند تجاوز حدود المعالج أو الذاكرة أو القرص مع تشفير الأسرار وحظر SSRF.", BellRing],
      ["وكلاء الذكاء الاصطناعي وMCP", "اربط عملاء MCP عبر Streamable HTTP وOAuth2 PKCE مع أدوات محددة النطاق واختبار مباشر.", Bot],
      ["إدارة الخدمات", "صفحات مستقلة لـ Docker والعمليات وخدمات systemctl وNginx وCoolify.", Activity],
      ["المفاتيح والثقة", "أدر مفاتيح SSH المشفرة وتحقق من هوية الخادم بصرامة قبل الاتصال.", KeyRound],
    ] as const,
    steps: [
      ["٠١", "اربط جهازاً", "سجّل Agent باستخدام رمز مؤقت، أو أضف اتصال SSH موثوقاً."],
      ["٠٢", "استخدم قناة الاتصال المناسبة", "تُفضّل قناة Agent عندما تدعم العملية، ويُستخدم SSH عند الحاجة."],
      ["٠٣", "أنجز عملك بثقة", "افتح الطرفية، وأدر الملفات، وافحص الحالة، أو دع وكيل الذكاء الاصطناعي يساعدك ضمن قواعدك."],
    ],
    safeguards: [
      "التحقق الصارم من مفاتيح مضيف SSH",
      "تشفير بيانات الاعتماد ومفاتيح SSH وأسرار Webhooks",
      "حماية SSRF بحظر العناوين الخاصة والمحلية وعناوين البيانات الوصفية",
      "التحقق الصارم من مدخلات إعدادات Nginx لمنع حقن الأوامر",
      "أدوات MCP محددة النطاق وOAuth2 PKCE S256 وموافقات صريحة",
    ],
    faqs: [
      ["هل Momken Terminal مستضاف ذاتياً؟", "نعم. تشغّل تطبيق الويب وواجهة API وقاعدة البيانات على البنية التحتية التي تتحكم بها."],
      ["هل ينشئ Agent وSSH جهازين منفصلين؟", "لا. هما قناتا اتصال لهوية الجهاز نفسها. تُفضّل قناة Agent ويكون SSH بديلاً عند الحاجة."],
      ["هل يستطيع مساعد الذكاء الاصطناعي تنفيذ أوامر على خوادمي؟", "تُقيّد أدوات MCP بالأجهزة والصلاحيات الممنوحة لك، ويمكن أن تتطلب العمليات الحساسة موافقتك الصريحة."],
      ["هل يدعم اللغة العربية؟", "نعم. صُمم المنتج للعربية والإنجليزية مع دعم اتجاهي RTL وLTR."],
      ["هل هو مساحة عمل للفرق؟", "Momken Terminal مصمم حالياً لملكية الحساب الفردي. المؤسسات ومساحات العمل المشتركة ليست ضمن هذا الإصدار."],
    ],
  },
} as const;

function ProductPreview({ ar }: { ar: boolean }) {
  const nav = [[Server, ar ? "الأجهزة" : "Devices"], [Terminal, ar ? "الطرفية" : "Terminal"], [Folder, ar ? "الملفات" : "Files"], [Bot, "AI / MCP"]] as const;
  const stats = [[ar ? "الأجهزة" : "Devices", "08", ar ? "مسجلة" : "registered"], [ar ? "متصلة" : "Online", "06", ar ? "قنوات نشطة" : "active channels"], [ar ? "جلسات الطرفية" : "Terminal sessions", "03", ar ? "مفتوحة" : "open now"], [ar ? "عمليات MCP" : "MCP operations", "12", ar ? "هذا الأسبوع" : "this week"]];
  return <div className="relative mx-auto w-full max-w-[650px]">
    <div className="absolute -inset-8 rounded-[36px] bg-blue-500/10 blur-3xl" />
    <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#0f172a] shadow-[0_32px_100px_rgba(2,6,23,0.6)]">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex gap-2"><i className="size-2.5 rounded-full bg-rose-400/90" /><i className="size-2.5 rounded-full bg-amber-400/90" /><i className="size-2.5 rounded-full bg-emerald-400/90" /></div>
        <span className="font-mono text-[10px] tracking-wide text-slate-400">MOMKEN / TERMINAL</span>
        <span className="flex items-center gap-1.5 text-[10px] font-medium text-sky-400"><i className="size-1.5 rounded-full bg-emerald-400" />{ar ? "معاينة" : "DEMO VIEW"}</span>
      </div>
      <div className="grid grid-cols-[120px_1fr] sm:grid-cols-[176px_1fr]">
        <aside className="border-e border-slate-800 bg-slate-950/50 p-3 sm:p-4">
          <div className="mb-5 flex items-center gap-2 text-[10px] font-semibold text-slate-400"><Command size={12} /> WORKSPACE</div>
          {nav.map(([Icon, label], i) => <div key={label} className={"mb-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-[10px] sm:text-[11px] " + (i === 0 ? "bg-blue-500/15 font-medium text-sky-300" : "text-slate-400")}><Icon size={13} />{label}</div>)}
          <div className="mt-7 border-t border-slate-800 pt-4"><div className="mb-3 text-[9px] uppercase tracking-[.16em] text-slate-500">{ar ? "أجهزتك" : "YOUR DEVICES"}</div><div className="mb-3 flex items-center gap-2 text-[10px] text-slate-200"><i className="size-1.5 rounded-full bg-emerald-400" /> example-node-01</div><div className="flex items-center gap-2 text-[10px] text-slate-400"><i className="size-1.5 rounded-full bg-amber-400" /> staging-box</div></div>
        </aside>
        <div className="min-w-0 p-3 sm:p-6">
          <div className="mb-5 flex items-start justify-between gap-2"><div><div className="text-[10px] text-slate-400">{ar ? "مساحة العمل / الأجهزة" : "WORKSPACE / DEVICES"}</div><div className="mt-1 text-base font-semibold text-white">{ar ? "نظرة عامة" : "Overview"}</div></div><span className="rounded-md border border-sky-400/25 bg-sky-500/10 px-2 py-1 text-[9px] font-semibold text-sky-300">AGENT + MCP</span></div>
          <div className="grid grid-cols-2 gap-2 sm:gap-3">{stats.map(([label, value, sub]) => <div key={label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3"><div className="text-[9px] text-slate-400">{label}</div><div className="mt-1 text-xl font-semibold tabular-nums text-white">{value}</div><div className="text-[9px] text-slate-500">{sub}</div></div>)}</div>
          <div className="mt-4 rounded-xl border border-slate-800 bg-[#060a14] p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between"><span className="text-[10px] text-slate-400">{ar ? "معاينة طرفية" : "TERMINAL PREVIEW"}</span><span className="text-[9px] font-medium text-sky-400">AGENT · EXAMPLE</span></div>
            <div className="space-y-2 font-mono text-[9px] leading-relaxed sm:text-[11px]" dir="ltr"><div className="text-slate-400">root@example-node-01 <span className="text-sky-400">~</span></div><div><span className="text-sky-400">$</span> <span className="text-slate-100">uptime</span></div><div className="text-slate-400">06:42:11 up 18 days, 4:23, 2 users</div><div><span className="text-sky-400">$</span> <span className="text-slate-100">docker ps --format &quot;table NAMES&quot;</span></div><div className="text-slate-400">api · web · postgres · worker</div><div className="flex items-center gap-2 text-sky-400">$ <i className="h-3 w-[6px] bg-sky-400" /></div></div>
          </div>
          <div className="mt-3 flex items-center gap-2 text-[9px] text-slate-400"><ShieldCheck size={12} className="text-emerald-400" />{ar ? "بيانات تجريبية · معاينة توضيحية للواجهة" : "SAMPLE DATA · ILLUSTRATIVE INTERFACE"}</div>
        </div>
      </div>
    </div>
    <div className="absolute -bottom-5 -start-3 hidden items-center gap-2.5 rounded-xl border border-slate-800 bg-[#0f172a] px-4 py-3 shadow-xl sm:flex"><span className="grid size-8 place-items-center rounded-lg bg-blue-500/15 text-sky-400"><Radio size={16} /></span><span><b className="block text-[10px] text-white">Sample device</b><small className="text-[9px] text-slate-400">example-node-01</small></span></div>
  </div>;
}

async function MarketingContent({ searchParams }: { searchParams: MarketingSearchParams }) {
  const locale = await resolveMarketingLocale(searchParams);
  const ar = locale === "ar";
  const t = contentByLocale[locale];
  return <main dir={ar ? "rtl" : "ltr"} lang={locale} className="min-h-screen overflow-x-clip bg-[#0a0f1c] text-slate-50 selection:bg-blue-500/30">
    <MarketingBackground />
    <MarketingHeader locale={locale} basePath="/marketing" />

    <section className="relative z-10 mx-auto grid max-w-7xl items-center gap-12 px-4 pb-20 pt-14 sm:px-8 sm:pt-20 lg:grid-cols-[.92fr_1.08fr] lg:gap-10 lg:pb-28 lg:pt-24">
      <div><div className="mb-6 inline-flex items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-[11px] font-semibold tracking-[.12em] text-sky-300">{t.eyebrow}</div>
        <h1 className="max-w-xl text-[clamp(2.5rem,5.5vw,4.75rem)] font-semibold leading-[1.06] tracking-tight text-white">{t.title}<span className="block text-sky-400">{t.accent}</span></h1>
        <p className="mt-6 max-w-lg text-base leading-8 text-slate-300 sm:text-lg">{t.intro}</p>
        <div className="mt-8 flex flex-wrap items-center gap-3"><Link href="/register" className="inline-flex min-h-11 items-center gap-2.5 rounded-xl bg-[#2563eb] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition-colors hover:bg-[#1d4ed8]">{t.start}{ar ? <ArrowLeft size={16} /> : <ArrowUpRight size={16} />}</Link><a href="#platform" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/50 px-5 py-3 text-sm font-semibold text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800">{t.explore}<ArrowDown size={15} /></a></div>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-400"><span className="flex items-center gap-2"><LockKeyhole size={14} className="text-sky-400" />{t.note[0]}</span><span className="flex items-center gap-2"><Network size={14} className="text-sky-400" />{t.note[1]}</span><span className="flex items-center gap-2"><Bot size={14} className="text-sky-400" />{t.note[2]}</span></div>
      </div><ProductPreview ar={ar} />
    </section>

    <section id="platform" className="relative z-10 border-y border-slate-800/90 bg-[#0f172a] py-20 sm:py-24"><div className="mx-auto max-w-7xl px-4 sm:px-8">
      <div className="mb-12 flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl"><div className="mb-3 text-[11px] font-semibold tracking-[.18em] text-sky-400">01 / PLATFORM</div><h2 className="text-3xl font-semibold tracking-tight sm:text-5xl">{t.platform}</h2><p className="mt-4 text-base leading-8 text-slate-300">{t.platformText}</p></div>
        <Link href={`/marketing/features?lang=${locale}`} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-2.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-blue-500/20">{t.seeAllFeatures}{ar ? <ArrowLeft size={14} /> : <ArrowUpRight size={14} />}</Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{t.features.map(([title, description, Icon], i) => <article key={title} className="group rounded-2xl border border-slate-800 bg-[#0a0f1c] p-6 transition-colors hover:border-blue-500/40"><div className="mb-7 flex items-center justify-between"><span className="grid size-11 place-items-center rounded-xl border border-blue-500/25 bg-blue-500/10 text-sky-400"><Icon size={19} /></span><span className="font-mono text-xs text-slate-500">0{i + 1}</span></div><h3 className="text-lg font-semibold text-white">{title}</h3><p className="mt-3 text-sm leading-7 text-slate-400">{description}</p><div className="mt-6 h-px w-10 bg-sky-400/50 transition-all group-hover:w-16" /></article>)}</div>
    </div></section>

    <section id="how" className="relative z-10 py-20 sm:py-24"><div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-8 lg:grid-cols-[.8fr_1.2fr] lg:gap-20">
      <div><div className="mb-3 text-[11px] font-semibold tracking-[.18em] text-sky-400">02 / CONNECTION</div><h2 className="text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{t.how}</h2><p className="mt-5 text-base leading-8 text-slate-300">{t.howText}</p><div className="mt-8 flex items-center gap-3 text-xs text-slate-400"><GitBranch size={15} className="text-sky-400" />{ar ? "قناة مرنة مع هوية موحدة للجهاز" : "Flexible channels. One device identity."}</div></div>
      <div className="space-y-3">{t.steps.map(([num, title, body]) => <div key={num} className="grid grid-cols-[48px_1fr] gap-4 rounded-2xl border border-slate-800 bg-[#0f172a]/70 p-5 sm:grid-cols-[64px_1fr] sm:p-7"><div className="font-mono text-xl font-semibold text-sky-400">{num}</div><div><h3 className="text-base font-semibold text-white sm:text-lg">{title}</h3><p className="mt-2 text-sm leading-7 text-slate-400">{body}</p></div></div>)}</div>
    </div></section>

    <section id="security" className="relative z-10 border-y border-slate-800/90 bg-[#0f172a] py-20 sm:py-24"><div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-8 lg:grid-cols-2">
      <div><div className="mb-3 text-[11px] font-semibold tracking-[.18em] text-sky-400">03 / TRUST BY DESIGN</div><h2 className="max-w-lg text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{t.security}</h2><p className="mt-5 max-w-lg text-base leading-8 text-slate-300">{t.securityText}</p><div className="mt-8 flex flex-wrap items-center gap-3"><Link href={`/marketing/security?lang=${locale}`} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-2.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-blue-500/20"><ShieldCheck size={15} />{t.securityLink}{ar ? <ArrowLeft size={14} /> : <ArrowUpRight size={14} />}</Link></div></div>
      <div className="rounded-2xl border border-slate-800 bg-[#0a0f1c] p-6 sm:p-8"><div className="mb-6 flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-blue-500/10 text-sky-400"><ShieldCheck size={20} /></span><div><div className="text-sm font-semibold text-white">{ar ? "ضوابط الوصول" : "Access safeguards"}</div><div className="mt-1 text-xs text-slate-400">{ar ? "حماية متعددة الطبقات" : "Multiple layers of protection"}</div></div></div><ul className="space-y-4">{t.safeguards.map((item) => <li key={item} className="flex items-start gap-3 text-sm text-slate-300"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md bg-emerald-500/15 text-emerald-400"><Check size={12} /></span>{item}</li>)}</ul></div>
    </div></section>

    <section className="relative z-10 py-20 sm:py-24"><div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-8 lg:grid-cols-[1fr_.9fr]">
      <div><div className="mb-3 text-[11px] font-semibold tracking-[.18em] text-sky-400">04 / MCP CONNECTIVITY</div><h2 className="max-w-xl text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{t.mcp}</h2><p className="mt-5 max-w-xl text-base leading-8 text-slate-300">{t.mcpText}</p><div className="mt-7 flex flex-wrap gap-2">{["MCP", "OAuth2 PKCE S256", "Read / Write / Exec", "Approvals"].map(tag => <span key={tag} className="rounded-md border border-slate-800 bg-slate-900/70 px-3 py-1.5 font-mono text-[11px] text-slate-300">{tag}</span>)}</div><div className="mt-8"><Link href={`/marketing/mcp?lang=${locale}`} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-2.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-blue-500/20">{t.mcpLink}{ar ? <ArrowLeft size={14} /> : <ArrowUpRight size={14} />}</Link></div></div>
      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-[#060a14] shadow-2xl" dir="ltr"><div className="flex items-center justify-between border-b border-slate-800 px-4 py-3"><div className="flex items-center gap-2 text-xs text-slate-300"><Workflow size={14} className="text-sky-400" /> MCP connection</div><span className="rounded-md bg-slate-800 px-2 py-1 font-mono text-[9px] text-slate-400">STREAMABLE HTTP</span></div><div className="p-5 font-mono text-xs leading-7 sm:p-7"><div className="text-slate-500">{"// Connect your MCP client"}</div><div className="mt-3 text-sky-400">{"{"}</div><div className="ps-4 text-slate-200"><span className="text-sky-400">&quot;server&quot;</span>: &quot;Momken Terminal&quot;,</div><div className="ps-4 text-slate-200"><span className="text-sky-400">&quot;transport&quot;</span>: &quot;streamable-http&quot;,</div><div className="ps-4 break-all text-slate-200"><span className="text-sky-400">&quot;endpoint&quot;</span>: &quot;https://your-host/mcp&quot;</div><div className="text-sky-400">{"}"}</div><div className="mt-5 flex items-center gap-2 border-t border-slate-800 pt-4 text-[10px] text-slate-400"><LockKeyhole size={12} className="text-sky-400" />{ar ? "الرابط توضيحي — استخدم نطاق خادمك" : "Illustrative endpoint — use your own host domain"}</div></div></div>
    </div></section>

    <section id="faq" className="relative z-10 border-t border-slate-800/90 bg-[#0f172a] py-20 sm:py-24"><div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-8 lg:grid-cols-[.7fr_1.3fr]"><div><div className="mb-3 text-[11px] font-semibold tracking-[.18em] text-sky-400">05 / FAQ</div><h2 className="text-3xl font-semibold tracking-tight sm:text-5xl">{t.faq}</h2></div><div className="divide-y divide-slate-800 border-y border-slate-800">{t.faqs.map(([q, a], i) => <details key={q} className="group py-5" open={i === 0}><summary className="flex cursor-pointer list-none items-center justify-between gap-5 text-sm font-semibold text-slate-100 marker:hidden [&::-webkit-details-marker]:hidden"><span>{q}</span><ChevronDown size={17} className="shrink-0 text-sky-400 transition group-open:rotate-180" /></summary><p className="max-w-2xl pt-4 text-sm leading-7 text-slate-400">{a}</p></details>)}</div></div></section>

    <section className="relative z-10 px-4 py-16 sm:px-8 sm:py-24"><div className="relative mx-auto max-w-7xl overflow-hidden rounded-3xl border border-blue-500/30 bg-gradient-to-br from-[#1d4ed8] to-[#0f172a] px-6 py-12 text-white shadow-xl sm:px-14 sm:py-16"><div className="relative max-w-2xl"><div className="mb-3 text-[11px] font-semibold tracking-[.18em] text-sky-200">MOMKEN TERMINAL</div><h2 className="text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{t.cta}</h2><p className="mt-4 max-w-xl text-sm leading-7 text-blue-100/85 sm:text-base">{t.ctaText}</p><div className="mt-8 flex flex-wrap gap-3"><Link href="/register" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-slate-100">{t.create}{ar ? <ArrowLeft size={15} /> : <ArrowUpRight size={15} />}</Link><Link href="/login" className="inline-flex min-h-11 items-center rounded-xl border border-white/25 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10">{t.login}</Link></div></div></div></section>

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
