"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { isAdminRole } from "@/lib/format";
import {
  createReconnectingSseClient,
  type ReconnectingSseClient,
  type SseConnectionState,
} from "@/lib/sse-reconnect";
import type {
  AdminAuditRow,
  AdminLocale,
  AdminOverview,
  AdminSessionUser,
  SystemStatusPayload,
} from "@/lib/types";

const LOCALE_STORAGE_KEY = "momken-locale";
const THEME_STORAGE_KEY = "momken-theme";

const INITIAL_SSE_STATE: SseConnectionState = {
  status: "connecting",
  attempt: 0,
  backoffMs: null,
  nextRetryAt: null,
  lastErrorAt: null,
};

interface AdminContextValue {
  locale: AdminLocale;
  ar: boolean;
  setLocale: (next: AdminLocale) => void;
  toggleLocale: () => void;
  session: AdminSessionUser | null;
  authLoading: boolean;
  isAuthorized: boolean;
  refreshAuth: () => Promise<AdminSessionUser | null>;
  logout: () => Promise<void>;
  systemStatus: SystemStatusPayload | null;
  liveOverview: AdminOverview | null;
  liveAuditEvents: AdminAuditRow[];
  streamState: SseConnectionState;
  reconnectStream: () => void;
  clearLiveAuditEvents: () => void;
}

const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin(): AdminContextValue {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin must be used within AdminProviders");
  return ctx;
}

const localeListeners = new Set<() => void>();

function subscribeLocale(cb: () => void): () => void {
  localeListeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === LOCALE_STORAGE_KEY) cb();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    localeListeners.delete(cb);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

function getLocaleSnapshot(): AdminLocale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === "en" || saved === "ar") return saved;
  } catch {
    // ignore storage errors
  }
  return "ar";
}

function getLocaleServerSnapshot(): AdminLocale {
  return "ar";
}

function AdminRuntimeProvider({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore(
    subscribeLocale,
    getLocaleSnapshot,
    getLocaleServerSnapshot,
  );
  const [session, setSession] = useState<AdminSessionUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [systemStatus, setSystemStatus] = useState<SystemStatusPayload | null>(null);
  const [liveOverview, setLiveOverview] = useState<AdminOverview | null>(null);
  const [liveAuditEvents, setLiveAuditEvents] = useState<AdminAuditRow[]>([]);
  const [streamState, setStreamState] = useState<SseConnectionState>(INITIAL_SSE_STATE);
  const sseRef = useRef<ReconnectingSseClient | null>(null);

  const isAuthorized = Boolean(session && isAdminRole(session.role));

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = locale === "ar" ? "rtl" : "ltr";
  }, [locale]);

  const setLocale = useCallback((next: AdminLocale) => {
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    localeListeners.forEach((cb) => cb());
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === "ar" ? "en" : "ar");
  }, [locale, setLocale]);

  const refreshAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/auth/me", { cache: "no-store" });
      if (!res.ok) {
        setSession(null);
        return null;
      }
      const data = await res.json();
      const user: AdminSessionUser = {
        id: data.id,
        name: data.name,
        email: data.email,
        role: data.role,
      };
      setSession(user);
      return user;
    } catch {
      setSession(null);
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/v1/auth/me", { cache: "no-store" });
        if (cancelled) return;
        if (!res.ok) {
          setSession(null);
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        setSession({
          id: data.id,
          name: data.name,
          email: data.email,
          role: data.role,
        });
      } catch {
        if (!cancelled) setSession(null);
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    } catch {
      // ignore network error during logout
    }
    sseRef.current?.close();
    sseRef.current = null;
    setSession(null);
    setSystemStatus(null);
    setLiveOverview(null);
    setLiveAuditEvents([]);
  }, []);

  useEffect(() => {
    if (!isAuthorized || typeof EventSource === "undefined") {
      return;
    }

    const client = createReconnectingSseClient({
      url: "/api/v1/admin/system-status/stream",
      withCredentials: true,
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      jitterRatio: 0.25,
      onStateChange: (next) => setStreamState(next),
      events: {
        status: (event) => {
          try {
            const payload = JSON.parse(event.data) as SystemStatusPayload;
            setSystemStatus(payload);
          } catch {
            // ignore malformed frame
          }
        },
        operational: (event) => {
          try {
            const payload = JSON.parse(event.data) as AdminOverview;
            if (typeof payload?.users_total === "number") {
              setLiveOverview(payload);
            }
          } catch {
            // ignore malformed frame
          }
        },
        audit: (event) => {
          try {
            const rows = JSON.parse(event.data) as AdminAuditRow[];
            if (Array.isArray(rows) && rows.length > 0) {
              setLiveAuditEvents((prev) => {
                const seen = new Set(prev.map((r) => r.id));
                const fresh = rows.filter((r) => !seen.has(r.id));
                if (fresh.length === 0) return prev;
                return [...fresh, ...prev].slice(0, 60);
              });
            }
          } catch {
            // ignore malformed frame
          }
        },
      },
    });

    sseRef.current = client;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      client.pause();
    } else {
      client.connect();
    }

    const onOnline = () => client.reconnectNow();
    const onOffline = () => client.pause();
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      client.close();
      sseRef.current = null;
    };
  }, [isAuthorized]);

  const reconnectStream = useCallback(() => {
    sseRef.current?.reconnectNow();
  }, []);

  const clearLiveAuditEvents = useCallback(() => {
    setLiveAuditEvents([]);
  }, []);

  const value = useMemo<AdminContextValue>(
    () => ({
      locale,
      ar: locale === "ar",
      setLocale,
      toggleLocale,
      session,
      authLoading,
      isAuthorized,
      refreshAuth,
      logout,
      systemStatus,
      liveOverview,
      liveAuditEvents,
      streamState,
      reconnectStream,
      clearLiveAuditEvents,
    }),
    [
      locale,
      setLocale,
      toggleLocale,
      session,
      authLoading,
      isAuthorized,
      refreshAuth,
      logout,
      systemStatus,
      liveOverview,
      liveAuditEvents,
      streamState,
      reconnectStream,
      clearLiveAuditEvents,
    ],
  );

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function AdminProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      storageKey={THEME_STORAGE_KEY}
      disableTransitionOnChange
    >
      <AdminRuntimeProvider>
        {children}
        <Toaster position="top-center" richColors closeButton />
      </AdminRuntimeProvider>
    </ThemeProvider>
  );
}
