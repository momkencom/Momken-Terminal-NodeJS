"use client";

import { Globe2, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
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
    persistedNote: string;
  }
> = {
  en: {
    title: "Workspace preferences",
    description:
      "Language direction and appearance are saved locally in your browser.",
    languageLabel: "Interface language",
    languageHint: "Switches labels and layout direction (RTL / LTR).",
    arabic: "العربية (RTL)",
    english: "English (LTR)",
    themeLabel: "Appearance",
    themeHint: "Choose light, dark, or match your system setting.",
    system: "System",
    light: "Light",
    dark: "Dark",
    persistedNote: "Preferences are stored in localStorage across sessions.",
  },
  ar: {
    title: "تفضيلات مساحة العمل",
    description: "يتم حفظ اللغة واتجاه الواجهة والمظهر محلياً في متصفحك.",
    languageLabel: "لغة الواجهة",
    languageHint: "تغيير لغة النصوص واتجاه التخطيط (من اليمين أو اليسار).",
    arabic: "العربية (RTL)",
    english: "English (LTR)",
    themeLabel: "المظهر",
    themeHint: "اختر الوضع الفاتح أو الداكن أو مطابقة إعدادات النظام.",
    system: "النظام",
    light: "فاتح",
    dark: "داكن",
    persistedNote: "تُحفظ التفضيلات في localStorage وتستمر عبر الجلسات.",
  },
};

export function WorkspacePreferencesSettings() {
  const { locale, isRTL, setLocale } = useLocale();
  const { theme, setTheme } = useTheme();
  const mounted = useHydrated();
  const t = copy[locale];
  const activeTheme = mounted ? (theme ?? "system") : "system";

  return (
    <Card className="rounded-lg border-border shadow-none" dir={isRTL ? "rtl" : "ltr"}>
      <CardHeader className="border-b border-border pb-4">
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <Globe2 className="size-4 text-primary" />
          {t.title}
        </CardTitle>
        <CardDescription>{t.description}</CardDescription>
      </CardHeader>
      <CardContent className="divide-y divide-border p-0">
        <div className="flex flex-col justify-between gap-3 px-6 py-4 sm:flex-row sm:items-center">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t.languageLabel}
            </p>
            <p className="text-xs text-muted-foreground">{t.languageHint}</p>
          </div>
          <div
            role="group"
            aria-label={t.languageLabel}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 p-1"
          >
            <Button
              type="button"
              size="sm"
              variant={locale === "ar" ? "default" : "ghost"}
              className="h-8 whitespace-nowrap px-3 text-xs"
              onClick={() => setLocale("ar")}
            >
              {t.arabic}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={locale === "en" ? "default" : "ghost"}
              className="h-8 whitespace-nowrap px-3 text-xs"
              onClick={() => setLocale("en")}
            >
              {t.english}
            </Button>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 px-6 py-4 sm:flex-row sm:items-center">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t.themeLabel}
            </p>
            <p className="text-xs text-muted-foreground">{t.themeHint}</p>
          </div>
          <div
            role="group"
            aria-label={t.themeLabel}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 p-1"
          >
            <Button
              type="button"
              size="sm"
              variant={activeTheme === "system" ? "default" : "ghost"}
              className="h-8 gap-1.5 whitespace-nowrap px-3 text-xs"
              onClick={() => setTheme("system")}
            >
              <Monitor className="size-3.5" />
              {t.system}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTheme === "light" ? "default" : "ghost"}
              className="h-8 gap-1.5 whitespace-nowrap px-3 text-xs"
              onClick={() => setTheme("light")}
            >
              <Sun className="size-3.5" />
              {t.light}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTheme === "dark" ? "default" : "ghost"}
              className="h-8 gap-1.5 whitespace-nowrap px-3 text-xs"
              onClick={() => setTheme("dark")}
            >
              <Moon className="size-3.5" />
              {t.dark}
            </Button>
          </div>
        </div>

        <div className="px-6 py-3 text-xs text-muted-foreground">
          {t.persistedNote}
        </div>
      </CardContent>
    </Card>
  );
}
