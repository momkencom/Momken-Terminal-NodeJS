"use client";

import { useTheme } from "next-themes";
import { useCallback, useContext, useEffect, useRef, useState, createContext, type ReactNode } from "react";
import { toast } from "sonner";
import { isApiReachable } from "@/lib/api-health";
import { useLocale, type UserPreferences } from "@/lib/preferences";

export type Host = {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  auth_type: "password" | "private_key" | "agent" | "vault_key";
  key_id?: string;
  jump_host_id?: string;
  folder_id?: string | null;
  tags?: string[];
  notes: string;
  created_at: string;
  trusted_host_key_fingerprint?: string;
  connection_type?: "ssh" | "agent" | "hybrid";
  agent_online?: boolean;
  agent_last_seen_at?: string;
  agent_version?: string;
};

export type HostFolder = {
  id: string;
  name: string;
  parent_id?: string | null;
  created_at: string;
};

type WorkspaceContextValue = {
  hosts: Host[];
  hostFolders: HostFolder[];
  loadingHosts: boolean;
  apiOnline: boolean;
  profile: { name: string; email: string; role: string };
  preferredDeviceHost: string;
  setPreferredDeviceHost: (id: string) => void;
  refreshWorkspace: () => void;
  renameDevice: (id: string, name: string) => Promise<void>;
  updateDeviceOrganization: (id: string, input: { folder_id: string | null; tags: string[] }) => Promise<void>;
  deleteDevice: (id: string) => Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { locale, hydrateFromAccount } = useLocale();
  const { theme, setTheme } = useTheme();
  const hydrateRef = useRef(hydrateFromAccount);
  const themeRef = useRef(theme);
  const setThemeRef = useRef(setTheme);
  useEffect(() => {
    hydrateRef.current = hydrateFromAccount;
    themeRef.current = theme;
    setThemeRef.current = setTheme;
  });

  const [hosts, setHosts] = useState<Host[]>([]);
  const [hostFolders, setHostFolders] = useState<HostFolder[]>([]);
  const [loadingHosts, setLoadingHosts] = useState(true);
  const [apiOnline, setApiOnline] = useState(false);
  const [profile, setProfile] = useState<{ name: string; email: string; role: string }>({
    name: "",
    email: "",
    role: "user",
  });
  const [preferredDeviceHost, setPreferredDeviceHost] = useState("");

  const refreshWorkspace = useCallback(() => {
    setLoadingHosts(true);
    fetch("/api/v1", { cache: "no-store" })
      .then((response) => setApiOnline(isApiReachable(response.status)))
      .catch(() => setApiOnline(false));
    fetch("/api/v1/host-folders", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<HostFolder[]>) : []))
      .then((items) => setHostFolders(Array.isArray(items) ? items : []))
      .catch(() => setHostFolders([]));
    fetch("/api/v1/hosts", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("API unavailable");
        return response.json() as Promise<Host[]>;
      })
      .then((items) => setHosts(items))
      .catch(() => {
        toast.error(
          locale === "ar" ? "تعذر تحديث الأجهزة" : "Could not refresh devices",
        );
      })
      .finally(() => setLoadingHosts(false));
  }, [locale]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1", { cache: "no-store" })
      .then((response) => {
        if (!cancelled) setApiOnline(isApiReachable(response.status));
      })
      .catch(() => {
        if (!cancelled) setApiOnline(false);
      });
    fetch("/api/v1/auth/me", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          try {
            const setupRes = await fetch("/api/v1/auth/setup/status", {
              cache: "no-store",
            });
            if (setupRes.ok) {
              const status = (await setupRes.json()) as {
                setup_required?: boolean;
              };
              if (status?.setup_required === true) {
                window.location.replace("/setup");
                return;
              }
            }
          } catch {
            // Fall through to login redirect
          }
          window.location.replace(
            "/login?next=" +
              encodeURIComponent(window.location.pathname + window.location.search),
          );
          return;
        }
        const current = (await response.json()) as {
          name?: string;
          email?: string;
          role?: string;
          preferences?: Partial<UserPreferences>;
        };
        if (!cancelled) {
          setProfile({
            name: current.name ?? "",
            email: current.email ?? "",
            role: current.role ?? "user",
          });
          void hydrateRef.current(current.preferences ?? null, {
            currentTheme: themeRef.current,
            applyTheme: (nextTheme) => setThemeRef.current(nextTheme),
          });
        }
      })
      .catch(() => {
        window.location.replace("/login");
      });
    fetch("/api/v1/host-folders", { cache: "no-store" })
      .then((response) =>
        response.ok ? (response.json() as Promise<HostFolder[]>) : [],
      )
      .then((items) => {
        if (!cancelled) setHostFolders(Array.isArray(items) ? items : []);
      })
      .catch(() => {
        if (!cancelled) setHostFolders([]);
      });
    fetch("/api/v1/hosts", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("API unavailable");
        return response.json() as Promise<Host[]>;
      })
      .then((items) => {
        if (!cancelled) setHosts(items);
      })
      .catch(() => {
        if (!cancelled) setHosts([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingHosts(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const renameDevice = useCallback(async (id: string, name: string) => {
    const response = await fetch(`/api/v1/hosts/${encodeURIComponent(id)}/name`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      name?: string;
    };
    if (!response.ok) throw new Error(body.error || "Could not rename device");
    setHosts((current) =>
      current.map((host) =>
        host.id === id ? { ...host, name: body.name || name } : host,
      ),
    );
    toast.success(
      locale === "ar" ? "تم تغيير اسم الجهاز" : "Device name updated",
    );
  }, [locale]);

  const updateDeviceOrganization = useCallback(
    async (id: string, input: { folder_id: string | null; tags: string[] }) => {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(id)}/organization`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      const body = (await response.json().catch(() => ({}))) as Partial<Host> & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(body.error || "Could not update device organization");
      }
      setHosts((current) =>
        current.map((host) =>
          host.id === id
            ? {
                ...host,
                folder_id: body.folder_id ?? null,
                tags: Array.isArray(body.tags) ? body.tags : [],
              }
            : host,
        ),
      );
      toast.success(
        locale === "ar" ? "تم تحديث تنظيم الجهاز" : "Device organization updated",
      );
    },
    [locale],
  );

  const deleteDevice = useCallback(async (id: string) => {
    const response = await fetch("/api/v1/hosts/" + encodeURIComponent(id), {
      method: "DELETE",
    });
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    if (!response.ok) throw new Error(body.error || "Could not delete device");
    setHosts((current) => current.filter((host) => host.id !== id));
    toast.success(locale === "ar" ? "تم حذف الجهاز" : "Device deleted");
  }, [locale]);

  return (
    <WorkspaceContext.Provider
      value={{
        hosts,
        hostFolders,
        loadingHosts,
        apiOnline,
        profile,
        preferredDeviceHost,
        setPreferredDeviceHost,
        refreshWorkspace,
        renameDevice,
        updateDeviceOrganization,
        deleteDevice,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used within WorkspaceProvider");
  }
  return ctx;
}
