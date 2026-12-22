"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_APP_CONFIG, type AppConfig } from "@/lib/app-config";

const AppConfigContext = createContext<AppConfig>(DEFAULT_APP_CONFIG);

export function AppConfigProvider({
  initialConfig,
  children,
}: {
  initialConfig: AppConfig;
  children: ReactNode;
}) {
  return (
    <AppConfigContext.Provider value={initialConfig}>
      {children}
    </AppConfigContext.Provider>
  );
}

export function useAppConfig(): AppConfig {
  return useContext(AppConfigContext);
}
