"use client";

import { ThemeProvider as NextThemeProvider } from "next-themes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PreferencesProvider, THEME_STORAGE_KEY } from "@/lib/preferences";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <NextThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      storageKey={THEME_STORAGE_KEY}
      disableTransitionOnChange
    >
      <PreferencesProvider>
        <TooltipProvider delay={300}>{children}</TooltipProvider>
      </PreferencesProvider>
    </NextThemeProvider>
  );
}
