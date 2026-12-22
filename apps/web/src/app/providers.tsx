"use client";

import { useEffect, useRef } from "react";
import { ThemeProvider as NextThemeProvider, useTheme } from "next-themes";
import { AppConfigProvider } from "@/components/app-config-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DEFAULT_APP_CONFIG, type AppConfig } from "@/lib/app-config";
import {
  PreferencesProvider,
  THEME_STORAGE_KEY,
  useLocale,
  writeStoredThemeMirror,
} from "@/lib/preferences";
import { normalizeTheme } from "@/lib/preferences-sync";
import { useHydrated } from "@/lib/theme-hydration";

function ThemeAndPreferenceSyncBridge() {
  const { theme } = useTheme();
  const mounted = useHydrated();
  const { persistThemeToServer, shouldSkipThemeEffectOnce } = useLocale();
  const prevThemeRef = useRef<string | null>(null);

  useEffect(() => {
    if (!mounted) return;
    const normalized = normalizeTheme(theme) ?? "system";

    if (prevThemeRef.current === null) {
      prevThemeRef.current = normalized;
      return;
    }

    if (prevThemeRef.current === normalized) {
      return;
    }

    prevThemeRef.current = normalized;
    if (shouldSkipThemeEffectOnce()) {
      writeStoredThemeMirror(normalized);
      return;
    }
    persistThemeToServer(normalized);
  }, [mounted, theme, persistThemeToServer, shouldSkipThemeEffectOnce]);

  return null;
}

export function Providers({
  initialAppConfig = DEFAULT_APP_CONFIG,
  children,
}: {
  initialAppConfig?: AppConfig;
  children: React.ReactNode;
}) {
  return (
    <AppConfigProvider initialConfig={initialAppConfig}>
      <NextThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        storageKey={THEME_STORAGE_KEY}
        disableTransitionOnChange
      >
        <PreferencesProvider>
          <ThemeAndPreferenceSyncBridge />
          <TooltipProvider delay={300}>{children}</TooltipProvider>
        </PreferencesProvider>
      </NextThemeProvider>
    </AppConfigProvider>
  );
}
