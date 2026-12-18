"use client";

import {
  createContext,
  type FormEvent,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { isApiReachable } from "@/lib/api-health";
import { useLocale } from "@/lib/preferences";
import { workspaceRouteBySection } from "@/lib/workspace-navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

export type Host = {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  auth_type: "password" | "private_key" | "agent" | "vault_key";
  key_id?: string;
  jump_host_id?: string;
  notes: string;
  created_at: string;
  trusted_host_key_fingerprint?: string;
  connection_type?: "ssh" | "agent" | "hybrid";
  agent_online?: boolean;
};

export type SSHKeyOption = {
  id: string;
  name: string;
  key_type: string;
  fingerprint: string;
};

type SSHConfigEntry = {
  alias: string;
  hostname: string;
  port: number;
  username: string;
  identity_file?: string;
  proxy_jump?: string[];
};

const dialogCopy = {
  en: {
    addHost: "Add host",
    encryptedNotice: "Credentials are encrypted before storage.",
    hostSaved: "SSH host saved",
    saveError: "Could not save host",
    hostName: "Host name",
    hostname: "Hostname or IP",
    port: "SSH port",
    username: "SSH username",
    authMethod: "Authentication method",
    password: "Password",
    privateKey: "Private key",
    vaultKey: "Saved SSH key",
    selectKey: "Select a saved key",
    noKeys: "No saved keys — create one in SSH Keys first",
    credential: "Credential",
    notes: "Notes",
    optional: "Optional",
    cancel: "Cancel",
    save: "Save host",
    saving: "Saving…",
    jumpHost: "Connect through jump host",
    directConnection: "Direct connection",
    jumpHostHint: "Optional bastion host. The jump chain is limited to three hosts.",
    importConfig: "Import OpenSSH config",
    configPlaceholder: "Paste your ~/.ssh/config here…",
    parseConfig: "Parse config",
    importing: "Importing…",
    importHosts: "Import hosts",
    configSecurity:
      "Only Host, HostName, Port, User, IdentityFile and ProxyJump are imported. ProxyCommand and Include are rejected; no shell commands are executed.",
    identityNote:
      "IdentityFile is imported as a reference only. Private key contents are never uploaded.",
    importedCount: "hosts imported",
  },
  ar: {
    addHost: "إضافة خادم",
    encryptedNotice: "يتم تشفير بيانات الاعتماد قبل تخزينها.",
    hostSaved: "تم حفظ خادم SSH",
    saveError: "تعذر حفظ الخادم",
    hostName: "اسم الخادم",
    hostname: "اسم المضيف أو IP",
    port: "منفذ SSH",
    username: "اسم مستخدم SSH",
    authMethod: "طريقة المصادقة",
    password: "كلمة المرور",
    privateKey: "مفتاح خاص",
    vaultKey: "مفتاح محفوظ",
    selectKey: "اختر مفتاحاً محفوظاً",
    noKeys: "لا توجد مفاتيح محفوظة — أنشئ مفتاحاً أولاً",
    credential: "بيانات الاعتماد",
    notes: "ملاحظات",
    optional: "اختياري",
    cancel: "إلغاء",
    save: "حفظ الخادم",
    saving: "جارٍ الحفظ…",
    jumpHost: "الاتصال عبر خادم وسيط",
    directConnection: "اتصال مباشر",
    jumpHostHint: "اختياري: خادم وسيط Bastion. الحد الأقصى لسلسلة القفز ثلاث خوادم.",
    importConfig: "استيراد إعدادات OpenSSH",
    configPlaceholder: "الصق محتوى ~/.ssh/config هنا…",
    parseConfig: "تحليل الإعدادات",
    importing: "جارٍ الاستيراد…",
    importHosts: "استيراد الخوادم",
    configSecurity:
      "يتم استيراد Host وHostName وPort وUser وIdentityFile وProxyJump فقط. يتم رفض ProxyCommand وInclude ولا تُنفذ أي أوامر طرفية.",
    identityNote:
      "يتم استيراد مسار IdentityFile كمرجع فقط دون رفع المفتاح الخاص.",
    importedCount: "خوادم تم استيرادها",
  },
} as const;

type WorkspaceContextValue = {
  hosts: Host[];
  sshKeys: SSHKeyOption[];
  loadingHosts: boolean;
  apiOnline: boolean;
  profile: { name: string; email: string };
  preferredDeviceHost: string;
  setPreferredDeviceHost: (id: string) => void;
  agentHostToLink: string;
  setAgentHostToLink: (id: string) => void;
  refreshWorkspace: () => void;
  openAddHostDialog: () => void;
  openSSHConfigDialog: () => void;
  renameDevice: (id: string, name: string) => Promise<void>;
  deleteDevice: (id: string) => Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { locale, isRTL } = useLocale();
  const t = dialogCopy[locale];

  const [hosts, setHosts] = useState<Host[]>([]);
  const [sshKeys, setSSHKeys] = useState<SSHKeyOption[]>([]);
  const [loadingHosts, setLoadingHosts] = useState(true);
  const [apiOnline, setApiOnline] = useState(false);
  const [profile, setProfile] = useState<{ name: string; email: string }>({
    name: "",
    email: "",
  });
  const [preferredDeviceHost, setPreferredDeviceHost] = useState("");
  const [agentHostToLink, setAgentHostToLink] = useState("");

  const [showAddHost, setShowAddHost] = useState(false);
  const [showSSHConfig, setShowSSHConfig] = useState(false);
  const [sshConfigText, setSSHConfigText] = useState("");
  const [parsedSSHConfig, setParsedSSHConfig] = useState<SSHConfigEntry[]>([]);
  const [configBusy, setConfigBusy] = useState(false);
  const [authType, setAuthType] = useState<Host["auth_type"]>("password");
  const [selectedKeyID, setSelectedKeyID] = useState("");
  const [selectedJumpHostID, setSelectedJumpHostID] = useState("");
  const [savingHost, setSavingHost] = useState(false);
  const [hostError, setHostError] = useState("");

  const refreshWorkspace = useCallback(() => {
    setLoadingHosts(true);
    fetch("/api/v1", { cache: "no-store" })
      .then((response) => setApiOnline(isApiReachable(response.status)))
      .catch(() => setApiOnline(false));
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
          window.location.replace(
            "/login?next=" +
              encodeURIComponent(window.location.pathname + window.location.search),
          );
          return;
        }
        const current = (await response.json()) as {
          name?: string;
          email?: string;
        };
        if (!cancelled) {
          setProfile({ name: current.name ?? "", email: current.email ?? "" });
        }
      })
      .catch(() => {
        window.location.replace("/login");
      });
    fetch("/api/v1/keys", { cache: "no-store" })
      .then((response) =>
        response.ok ? (response.json() as Promise<SSHKeyOption[]>) : [],
      )
      .then((items) => {
        if (!cancelled) setSSHKeys(items);
      })
      .catch(() => {
        if (!cancelled) setSSHKeys([]);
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

  async function saveHost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingHost(true);
    setHostError("");
    const form = new FormData(event.currentTarget);
    const payload = {
      name: String(form.get("name") ?? ""),
      hostname: String(form.get("hostname") ?? ""),
      port: Number(form.get("port") ?? 22),
      username: String(form.get("username") ?? ""),
      auth_type: authType,
      key_id: authType === "vault_key" ? selectedKeyID : "",
      jump_host_id: selectedJumpHostID,
      credential:
        authType === "agent" || authType === "vault_key"
          ? ""
          : String(form.get("credential") ?? ""),
      notes: String(form.get("notes") ?? ""),
    };
    try {
      const response = await fetch("/api/v1/hosts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? t.saveError);
      const created = result as Host;
      setHosts((current) => [...current, created]);
      setAgentHostToLink(created.id);
      setShowAddHost(false);
      setSelectedKeyID("");
      setSelectedJumpHostID("");
      setAuthType("password");
      toast.success(t.hostSaved, { description: t.encryptedNotice });
      router.push(workspaceRouteBySection.connect);
    } catch (error) {
      const message = error instanceof Error ? error.message : t.saveError;
      setHostError(message);
      toast.error(t.saveError, { description: message });
    } finally {
      setSavingHost(false);
    }
  }

  async function parseSSHConfig() {
    setConfigBusy(true);
    try {
      const response = await fetch("/api/v1/ssh-config/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: sshConfigText }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error ?? "Could not parse SSH config");
      }
      setParsedSSHConfig(result as SSHConfigEntry[]);
      if (!(result as SSHConfigEntry[]).length) {
        toast.info("No host entries found");
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not parse SSH config",
      );
      setParsedSSHConfig([]);
    } finally {
      setConfigBusy(false);
    }
  }

  async function importSSHConfig() {
    setConfigBusy(true);
    const pending = [...parsedSSHConfig];
    const ids = new Map(
      hosts.map((host) => [host.name.toLowerCase(), host.id]),
    );
    const imported: Host[] = [];
    try {
      while (pending.length) {
        let progressed = false;
        for (let i = pending.length - 1; i >= 0; i--) {
          const entry = pending[i];
          const jumpAlias = entry.proxy_jump?.[entry.proxy_jump.length - 1];
          const jumpID = jumpAlias
            ? ids.get(jumpAlias.toLowerCase())
            : undefined;
          if (jumpAlias && !jumpID) continue;
          if (ids.has(entry.alias.toLowerCase())) {
            pending.splice(i, 1);
            progressed = true;
            continue;
          }
          const response = await fetch("/api/v1/hosts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: entry.alias,
              hostname: entry.hostname,
              port: entry.port,
              username: entry.username,
              auth_type: "agent",
              jump_host_id: jumpID ?? "",
              credential: "",
              notes: entry.identity_file
                ? `Imported IdentityFile reference: ${entry.identity_file}`
                : "Imported from OpenSSH config",
            }),
          });
          const result = await response.json();
          if (!response.ok) {
            throw new Error(
              `${entry.alias}: ${result.error ?? "Import failed"}`,
            );
          }
          const host = result as Host;
          ids.set(entry.alias.toLowerCase(), host.id);
          imported.push(host);
          pending.splice(i, 1);
          progressed = true;
        }
        if (!progressed) {
          throw new Error(
            "Could not resolve ProxyJump dependencies. Check aliases and circular references.",
          );
        }
      }
      setHosts((current) => [...current, ...imported]);
      setShowSSHConfig(false);
      setParsedSSHConfig([]);
      setSSHConfigText("");
      toast.success(`${imported.length} ${t.importedCount}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed", {
        description: `${imported.length} imported before the error.`,
      });
      setHosts((current) => [...current, ...imported]);
    } finally {
      setConfigBusy(false);
    }
  }

  return (
    <WorkspaceContext.Provider
      value={{
        hosts,
        sshKeys,
        loadingHosts,
        apiOnline,
        profile,
        preferredDeviceHost,
        setPreferredDeviceHost,
        agentHostToLink,
        setAgentHostToLink,
        refreshWorkspace,
        openAddHostDialog: () => setShowAddHost(true),
        openSSHConfigDialog: () => setShowSSHConfig(true),
        renameDevice,
        deleteDevice,
      }}
    >
      {children}

      <Dialog open={showSSHConfig} onOpenChange={setShowSSHConfig}>
        <DialogContent
          className="max-h-[min(90vh,800px)] overflow-y-auto sm:max-w-2xl"
          dir={isRTL ? "rtl" : "ltr"}
        >
          <DialogHeader>
            <DialogTitle>{t.importConfig}</DialogTitle>
            <DialogDescription>{t.configSecurity}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Textarea
              value={sshConfigText}
              onChange={(event) => {
                setSSHConfigText(event.target.value);
                setParsedSSHConfig([]);
              }}
              rows={10}
              placeholder={t.configPlaceholder}
              className="font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">{t.identityNote}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={configBusy || !sshConfigText.trim()}
                onClick={() => void parseSSHConfig()}
              >
                {configBusy ? t.importing : t.parseConfig}
              </Button>
              {parsedSSHConfig.length > 0 && (
                <Button
                  type="button"
                  disabled={configBusy}
                  onClick={() => void importSSHConfig()}
                >
                  {configBusy
                    ? t.importing
                    : `${t.importHosts} (${parsedSSHConfig.length})`}
                </Button>
              )}
            </div>
            {parsedSSHConfig.length > 0 && (
              <div className="max-h-56 overflow-y-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Host</TableHead>
                      <TableHead>Endpoint</TableHead>
                      <TableHead>User</TableHead>
                      <TableHead>ProxyJump</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {parsedSSHConfig.map((entry) => (
                      <TableRow key={entry.alias}>
                        <TableCell className="font-medium">
                          {entry.alias}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {entry.hostname}:{entry.port}
                        </TableCell>
                        <TableCell>{entry.username}</TableCell>
                        <TableCell>
                          {entry.proxy_jump?.join(", ") ?? "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowSSHConfig(false)}
            >
              {t.cancel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showAddHost} onOpenChange={setShowAddHost}>
        <DialogContent
          className="max-h-[min(90vh,760px)] overflow-y-auto sm:max-w-lg"
          dir={isRTL ? "rtl" : "ltr"}
        >
          <DialogHeader>
            <DialogTitle>{t.addHost}</DialogTitle>
            <DialogDescription>{t.encryptedNotice}</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveHost} className="space-y-4">
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="host-name">{t.hostName}</FieldLabel>
                  <Input
                    id="host-name"
                    name="name"
                    required
                    maxLength={80}
                    placeholder="production-api-01"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="host-hostname">{t.hostname}</FieldLabel>
                  <Input
                    id="host-hostname"
                    name="hostname"
                    required
                    maxLength={255}
                    placeholder="server.example.com"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="host-port">{t.port}</FieldLabel>
                  <Input
                    id="host-port"
                    name="port"
                    type="number"
                    min="1"
                    max="65535"
                    defaultValue="22"
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="host-username">{t.username}</FieldLabel>
                  <Input
                    id="host-username"
                    name="username"
                    required
                    maxLength={80}
                    placeholder="ubuntu"
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel>{t.jumpHost}</FieldLabel>
                <Select
                  value={selectedJumpHostID || "direct"}
                  onValueChange={(value) =>
                    setSelectedJumpHostID(
                      value === "direct" ? "" : (value ?? ""),
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t.directConnection} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="direct">{t.directConnection}</SelectItem>
                    {hosts.map((host) => (
                      <SelectItem key={host.id} value={host.id}>
                        {host.name} · {host.hostname}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>{t.jumpHostHint}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel>{t.authMethod}</FieldLabel>
                <Select
                  value={authType}
                  onValueChange={(value) =>
                    setAuthType(value as Host["auth_type"])
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="password">{t.password}</SelectItem>
                    <SelectItem value="private_key">{t.privateKey}</SelectItem>
                    <SelectItem value="vault_key">{t.vaultKey}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {authType === "vault_key" && (
                <Field>
                  <FieldLabel>{t.selectKey}</FieldLabel>
                  <Select
                    value={selectedKeyID}
                    onValueChange={(value) => setSelectedKeyID(value ?? "")}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={t.selectKey} />
                    </SelectTrigger>
                    <SelectContent>
                      {sshKeys.map((key) => (
                        <SelectItem key={key.id} value={key.id}>
                          {key.name} · {key.key_type}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {sshKeys.length === 0 && (
                    <FieldDescription>{t.noKeys}</FieldDescription>
                  )}
                </Field>
              )}
              {authType !== "agent" && authType !== "vault_key" && (
                <Field>
                  <FieldLabel htmlFor="host-credential">
                    {t.credential}
                  </FieldLabel>
                  {authType === "private_key" ? (
                    <Textarea
                      id="host-credential"
                      name="credential"
                      required
                      rows={5}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      className="font-mono text-xs"
                    />
                  ) : (
                    <Input
                      id="host-credential"
                      name="credential"
                      type="password"
                      required
                      autoComplete="new-password"
                    />
                  )}
                  <FieldDescription>{t.encryptedNotice}</FieldDescription>
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor="host-notes">
                  {t.notes} ({t.optional})
                </FieldLabel>
                <Textarea id="host-notes" name="notes" rows={2} />
              </Field>
              {hostError && <FieldError>{hostError}</FieldError>}
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowAddHost(false)}
              >
                {t.cancel}
              </Button>
              <Button
                type="submit"
                disabled={
                  savingHost || (authType === "vault_key" && !selectedKeyID)
                }
              >
                {savingHost ? t.saving : t.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    return {
      hosts: [],
      loadingHosts: false,
      apiOnline: false,
      preferredDeviceHost: "",
      agentHostToLink: "",
      profile: null,
      refreshWorkspace: async () => {},
      renameDevice: async () => {},
      deleteDevice: async () => {},
      setPreferredDeviceHost: () => {},
      openAddHostDialog: () => {},
      openSSHConfigDialog: () => {},
    } as unknown as WorkspaceContextValue;
  }
  return ctx;
}
