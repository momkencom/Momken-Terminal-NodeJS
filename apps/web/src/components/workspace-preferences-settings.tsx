"use client";

import { CloudCheck, Globe2, LayoutList, Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { type Locale, useLocale } from "@/lib/preferences";
import { useHydrated } from "@/lib/theme-hydration";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const copy: Record<
  Locale,
  {
    title: string;
    description: string;
    languageLabel: string;
    languageHint: string;
    arabic: string;
    english: string;
    themeLabel: string;
    themeHint: string;
    system: string;
    light: string;
    dark: string;
    densityLabel: string;
    densityHint: string;
    comfortable: string;
    compact: string;
    syncedBadge: string;
    syncingBadge: string;
    localBadge: string;
    errorBadge: string;
    syncNow: string;
    syncSuccess: string;
    syncError: string;
    persistedNote: string;
  }
> = {
  en: {
    title: "Workspace preferences",
    description:
      "Language direction, appearance, and layout density are saved locally and synced to your account.",
    languageLabel: "Interface language",
    languageHint: "Switches labels and layout direction (RTL / LTR).",
    arabic: "العربية (RTL)",
    english: "English (LTR)",
    themeLabel: "Appearance",
    themeHint: "Choose light, dark, or match your system setting.",
    system: "System",
    light: "Light",
    dark: "Dark",
    densityLabel: "Interface density",
    densityHint: "Adjust vertical padding for dense operations tables or relaxed mobile spacing.",
    comfortable: "Comfortable",
    compact: "Compact",
    syncedBadge: "Synced with account",
    syncingBadge: "Syncing…",
    localBadge: "Saved locally",
    errorBadge: "Sync retry needed",
    syncNow: "Sync now",
    syncSuccess: "Preferences synced to your account",
    syncError: "Could not sync preferences right now",
    persistedNote:
      "Stored immediately in localStorage & sessionStorage and backed up to your database profile.",
  },
  ar: {
    title: "تفضيلات مساحة العمل",
    description:
      "تُحفظ اللغة واتجاه الواجهة والمظهر وكثافة العرض محلياً وتتم مزامنتها مع حسابك في قاعدة البيانات.",
    languageLabel: "لغة الواجهة",
    languageHint: "تغيير لغة النصوص واتجاه التخطيط (من اليمين أو اليسار).",
    arabic: "العربية (RTL)",
    english: "English (LTR)",
    themeLabel: "المظهر",
    themeHint: "اختر الوضع الفاتح أو الداكن أو مطابقة إعدادات النظام.",
    system: "النظام",
    light: "فاتح",
    dark: "داكن",
    densityLabel: "كثافة الواجهة",
    densityHint: "التحكم في المسافات بين العناصر لتناسب الجداول الكثيفة أو العرض المريح على الجوال.",
    comfortable: "مريح",
    compact: "مكثف",
    syncedBadge: "متزامن مع الحساب",
    syncingBadge: "جارٍ المزامنة…",
    localBadge: "محفوظ محلياً",
    errorBadge: "تعذرت المزامنة",
    syncNow: "مزامنة الآن",
    syncSuccess: "تمت مزامنة التفضيلات مع حسابك بنجاح",
    syncError: "تعذرت مزامنة التفضيلات حالياً",
    persistedNote:
      "يتم الحفظ الفوري في localStorage وsessionStorage مع المزامنة التلقائية إلى قاعدة البيانات.",
  },
};

export function WorkspacePreferencesSettings() {
  const { locale, isRTL, density, syncStatus, lastSyncedAt, setLocale, setDensity, syncNow } =
    useLocale();
  const { theme, setTheme } = useTheme();
  const mounted = useHydrated();
  const t = copy[locale];
  const activeTheme = mounted ? (theme ?? "system") : "system";

  const statusText =
    syncStatus === "syncing"
      ? t.syncingBadge
      : syncStatus === "synced"
        ? t.syncedBadge
        : syncStatus === "error"
          ? t.errorBadge
          : t.localBadge;

  return (
    <Card className="rounded-2xl border-border bg-card shadow-none" dir={isRTL ? "rtl" : "ltr"}>
      <CardHeader className="border-b border-border pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Globe2 className="size-4 text-muted-foreground" />
              {t.title}
            </CardTitle>
            <CardDescription>{t.description}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                syncStatus === "synced"
                  ? "border-[#10a37f]/30 bg-[#10a37f]/10 text-[#10a37f]"
                  : syncStatus === "error"
                    ? "border-destructive/30 bg-destructive/10 text-destructive"
                    : "border-border bg-muted/60 text-muted-foreground"
              }`}
            >
              <CloudCheck className="size-3.5" />
              <span>{statusText}</span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={syncStatus === "syncing"}
              onClick={async () => {
                const ok = await syncNow(activeTheme);
                if (ok) toast.success(t.syncSuccess);
                else toast.error(t.syncError);
              }}
            >
              <RefreshCw
                className={`size-3.5 ${syncStatus === "syncing" ? "animate-spin" : ""}`}
                data-icon="inline-start"
              />
              {t.syncNow}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="divide-y divide-border p-0">
        <div className="flex flex-col justify-between gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-6">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">{t.languageLabel}</p>
            <p className="text-xs text-muted-foreground">{t.languageHint}</p>
          </div>
          <div
            role="group"
            aria-label={t.languageLabel}
            className="inline-flex w-full items-center gap-1 rounded-lg border border-border bg-muted/50 p-1 sm:w-auto"
          >
            <Button
              type="button"
              size="sm"
              variant={locale === "ar" ? "default" : "ghost"}
              className="min-h-10 flex-1 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:flex-initial"
              onClick={() => setLocale("ar")}
            >
              {t.arabic}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={locale === "en" ? "default" : "ghost"}
              className="min-h-10 flex-1 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:flex-initial"
              onClick={() => setLocale("en")}
            >
              {t.english}
            </Button>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-6">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">{t.themeLabel}</p>
            <p className="text-xs text-muted-foreground">{t.themeHint}</p>
          </div>
          <div
            role="group"
            aria-label={t.themeLabel}
            className="inline-flex w-full items-center gap-1 rounded-lg border border-border bg-muted/50 p-1 sm:w-auto"
          >
            <Button
              type="button"
              size="sm"
              variant={activeTheme === "system" ? "default" : "ghost"}
              className="min-h-10 flex-1 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:flex-initial"
              onClick={() => setTheme("system")}
            >
              <Monitor className="size-3.5" />
              {t.system}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTheme === "light" ? "default" : "ghost"}
              className="min-h-10 flex-1 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:flex-initial"
              onClick={() => setTheme("light")}
            >
              <Sun className="size-3.5" />
              {t.light}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTheme === "dark" ? "default" : "ghost"}
              className="min-h-10 flex-1 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:flex-initial"
              onClick={() => setTheme("dark")}
            >
              <Moon className="size-3.5" />
              {t.dark}
            </Button>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-6">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">{t.densityLabel}</p>
            <p className="text-xs text-muted-foreground">{t.densityHint}</p>
          </div>
          <div
            role="group"
            aria-label={t.densityLabel}
            className="inline-flex w-full items-center gap-1 rounded-lg border border-border bg-muted/50 p-1 sm:w-auto"
          >
            <Button
              type="button"
              size="sm"
              variant={density === "comfortable" ? "default" : "ghost"}
              className="min-h-10 flex-1 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:flex-initial"
              onClick={() => setDensity("comfortable")}
            >
              <LayoutList className="size-3.5" />
              {t.comfortable}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={density === "compact" ? "default" : "ghost"}
              className="min-h-10 flex-1 gap-1.5 whitespace-nowrap px-3 text-xs sm:min-h-8 sm:flex-initial"
              onClick={() => setDensity("compact")}
            >
              <LayoutList className="size-3.5" />
              {t.compact}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-muted-foreground sm:px-6">
          <span>{t.persistedNote}</span>
          {lastSyncedAt && (
            <span className="font-mono text-[11px] tabular-nums" dir="ltr">
              {new Date(lastSyncedAt).toLocaleTimeString(locale === "ar" ? "ar-EG" : "en-US")}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
