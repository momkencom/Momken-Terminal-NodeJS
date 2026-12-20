import type { AdminLocale, AdminTab } from "./admin-types";

export const adminCopy: Record<
  AdminLocale,
  {
    brand: string;
    subtitle: string;
    tabs: Record<AdminTab, string>;
    loginTitle: string;
    loginDesc: string;
    email: string;
    password: string;
    signIn: string;
    demoAdmin: string;
    signOut: string;
    refresh: string;
    search: string;
    loading: string;
    errorBanner: string;
    forbidden: string;
    forbiddenDesc: string;
    themeToggle: string;
    langToggle: string;
  }
> = {
  ar: {
    brand: "منصة ممكن — الإدارة",
    subtitle: "إدارة المستخدمين والاشتراكات والمتجر وبوابات MCP",
    tabs: {
      overview: "نظرة عامة",
      users: "المستخدمون والصلاحيات",
      plans: "الاشتراكات والباقات",
      marketplace: "متجر التطبيقات",
      oauth: "مزودو OAuth",
      connections: "الحسابات المرتبطة",
      gateways: "بوابات MCP",
      audit: "سجل التدقيق",
    },
    loginTitle: "تسجيل دخول المشرف",
    loginDesc: "يتطلب الوصول إلى لوحة الإدارة حساباً بصلاحية admin أو super_admin.",
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    signIn: "تسجيل الدخول",
    demoAdmin: "دخول تجريبي كمشرف",
    signOut: "تسجيل الخروج",
    refresh: "تحديث",
    search: "بحث...",
    loading: "جارٍ التحميل...",
    errorBanner: "تعذر تحميل البيانات من الخادم",
    forbidden: "صلاحية غير كافية",
    forbiddenDesc: "هذا الحساب لا يملك صلاحية الإدارة المطلوبة للوصول إلى لوحة التحكم.",
    themeToggle: "تغيير المظهر",
    langToggle: "English",
  },
  en: {
    brand: "Momken Admin",
    subtitle: "Users, subscriptions, marketplace, and unified MCP governance",
    tabs: {
      overview: "Overview",
      users: "Users & Roles",
      plans: "Plans & Billing",
      marketplace: "Marketplace",
      oauth: "OAuth Providers",
      connections: "Connected Accounts",
      gateways: "MCP Gateways",
      audit: "Audit Log",
    },
    loginTitle: "Administrator Sign In",
    loginDesc: "Access requires an account with the admin or super_admin role.",
    email: "Email",
    password: "Password",
    signIn: "Sign in",
    demoAdmin: "Demo Admin Sign In",
    signOut: "Sign out",
    refresh: "Refresh",
    search: "Search...",
    loading: "Loading...",
    errorBanner: "Failed to load data from backend API",
    forbidden: "Access denied",
    forbiddenDesc: "Your account does not have administrator permissions for this console.",
    themeToggle: "Toggle theme",
    langToggle: "العربية",
  },
};
