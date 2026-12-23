"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BellRing,
  Bookmark,
  FolderOpen,
  KeyRound,
  Pencil,
  Play,
  Plus,
  Search,
  Server,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { JobSchedulesSection } from "@/components/operations/job-schedules-section";
import {
  OperationDeviceBar,
  OperationNoHostState,
} from "@/components/operations/operation-device-bar";
import { RemoteFileExplorer } from "@/components/operations/remote-file-explorer";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspace } from "@/components/workspace-context";
import { buildJobSecretRefs, getJobEligibleSecrets, type JobSecret } from "@/lib/job-secret-bindings";
import { resolveOperationHostID } from "@/lib/operation-host";
import { useLocale } from "@/lib/preferences";

type BackgroundJob = {
  id: string;
  host_id: string;
  command: string;
  status: string;
  output?: string | null;
  exit_code: number;
  error?: string | null;
  started_at: string;
  finished_at?: string | null;
};

type JobTemplate = {
  id: string;
  name: string;
  description: string;
  command: string;
  tags: string[];
  default_environment: "development" | "staging" | "production";
  created_at: string;
  updated_at: string;
};

type ResourceAlert = {
  id: number;
  key: string;
  metric: string;
  severity: string;
  value: number;
  threshold: number;
  message: string;
  status: "active" | "resolved";
  first_seen_at: string;
  last_seen_at: string;
  resolved_at?: string | null;
};

export function JobsView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hosts, hostFolders, preferredDeviceHost } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);
  const hostNameById = useMemo(
    () => new Map(hosts.map((host) => [host.id, host.name])),
    [hosts],
  );
  const folderNameById = useMemo(
    () => new Map(hostFolders.map((folder) => [folder.id, folder.name])),
    [hostFolders],
  );

  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [templates, setTemplates] = useState<JobTemplate[]>([]);
  const [alerts, setAlerts] = useState<ResourceAlert[]>([]);
  const [secrets, setSecrets] = useState<JobSecret[]>([]);
  const [loading, setLoading] = useState(false);

  const [command, setCommand] = useState("");
  const [environment, setEnvironment] = useState<"development" | "staging" | "production">("development");
  const [timeoutSec, setTimeoutSec] = useState("60");
  const [selectedSecrets, setSelectedSecrets] = useState<Record<string, string>>({});
  const [jobBusy, setJobBusy] = useState(false);
  const [expandedJobId, setExpandedJobId] = useState<string>("");
  const [historyScope, setHistoryScope] = useState<"host" | "all">("host");

  // Multi-tab console & file explorer state
  type ConsoleTab = {
    id: string;
    label: string;
    command: string;
    environment: "development" | "staging" | "production";
    timeoutSec: string;
    selectedSecrets: Record<string, string>;
    history: string[];
    historyIndex: number;
    activeJobId: string;
  };
  const [consoleTabs, setConsoleTabs] = useState<ConsoleTab[]>([
    {
      id: "tab-1",
      label: "1",
      command: "",
      environment: "development",
      timeoutSec: "60",
      selectedSecrets: {},
      history: [],
      historyIndex: -1,
      activeJobId: "",
    },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab-1");
  const nextTabNumberRef = useRef(2);
  const commandInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [desktopFilesOpen, setDesktopFilesOpen] = useState(true);
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false);

  // Multi-host target selection
  const [multiMode, setMultiMode] = useState(false);
  const [targetHostIds, setTargetHostIds] = useState<string[]>([]);
  const [targetFolderFilter, setTargetFolderFilter] = useState("all");
  const [targetTagFilter, setTargetTagFilter] = useState("all");

  // Saved templates UI
  const [templateSearch, setTemplateSearch] = useState("");
  const [templateTagFilter, setTemplateTagFilter] = useState("all");
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<JobTemplate | null>(null);
  const [tplName, setTplName] = useState("");
  const [tplDescription, setTplDescription] = useState("");
  const [tplCommand, setTplCommand] = useState("");
  const [tplTagsText, setTplTagsText] = useState("");
  const [tplEnv, setTplEnv] = useState<"development" | "staging" | "production">("development");
  const [tplBusy, setTplBusy] = useState(false);

  const eligibleSecrets = useMemo(
    () => getJobEligibleSecrets(secrets, hostID, environment),
    [secrets, hostID, environment],
  );

  const allHostTags = useMemo(() => {
    const set = new Set<string>();
    for (const host of hosts) {
      for (const tag of host.tags ?? []) set.add(tag);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [hosts]);

  const filteredTargetHosts = useMemo(() => {
    return hosts.filter((host) => {
      if (targetFolderFilter !== "all" && host.folder_id !== targetFolderFilter) {
        return false;
      }
      if (targetTagFilter !== "all" && !(host.tags ?? []).includes(targetTagFilter)) {
        return false;
      }
      return true;
    });
  }, [hosts, targetFolderFilter, targetTagFilter]);

  const allTemplateTags = useMemo(() => {
    const set = new Set<string>();
    for (const tpl of templates) {
      for (const tag of tpl.tags ?? []) set.add(tag);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [templates]);

  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (templateTagFilter !== "all" && !tpl.tags.includes(templateTagFilter)) {
        return false;
      }
      if (!q) return true;
      return `${tpl.name} ${tpl.description} ${tpl.command} ${tpl.tags.join(" ")}`
        .toLowerCase()
        .includes(q);
    });
  }, [templates, templateSearch, templateTagFilter]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const requests: Promise<Response>[] = [
        fetch("/api/v1/jobs", { cache: "no-store" }),
        fetch("/api/v1/secrets", { cache: "no-store" }),
        fetch("/api/v1/job-templates", { cache: "no-store" }),
      ];
      if (hostID) {
        requests.push(
          fetch(`/api/v1/hosts/${encodeURIComponent(hostID)}/alerts`, { cache: "no-store" }),
        );
      }
      const [jobsRes, secretsRes, templatesRes, alertsRes] = await Promise.all(requests);
      if (jobsRes.ok) {
        const list = (await jobsRes.json().catch(() => [])) as BackgroundJob[];
        setJobs(Array.isArray(list) ? list : []);
      }
      if (secretsRes.ok) {
        const secList = (await secretsRes.json().catch(() => [])) as JobSecret[];
        setSecrets(Array.isArray(secList) ? secList : []);
      }
      if (templatesRes.ok) {
        const tplList = (await templatesRes.json().catch(() => [])) as JobTemplate[];
        setTemplates(Array.isArray(tplList) ? tplList : []);
      }
      if (alertsRes && alertsRes.ok) {
        const alertList = (await alertsRes.json().catch(() => [])) as ResourceAlert[];
        setAlerts(Array.isArray(alertList) ? alertList : []);
      } else if (!hostID) {
        setAlerts([]);
      }
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  const [sseConnected, setSseConnected] = useState(false);
  const [scheduleSyncNonce, setScheduleSyncNonce] = useState(0);
  const refreshRef = useRef(refresh);
  const sseRefreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/v1/events/stream", {
      withCredentials: true,
    });

    const scheduleRefresh = (bumpSchedules = false) => {
      if (bumpSchedules) {
        setScheduleSyncNonce((n) => n + 1);
      }
      if (sseRefreshTimerRef.current !== null) return;
      sseRefreshTimerRef.current = window.setTimeout(() => {
        sseRefreshTimerRef.current = null;
        void refreshRef.current();
      }, 200);
    };

    const onConnected = () => setSseConnected(true);
    const onJobUpdated = () => scheduleRefresh(true);
    const onAlertUpdated = () => scheduleRefresh(false);
    const onError = () => setSseConnected(false);

    source.addEventListener("connected", onConnected);
    source.addEventListener("job.updated", onJobUpdated);
    source.addEventListener("alert.updated", onAlertUpdated);
    source.addEventListener("error", onError);

    return () => {
      source.removeEventListener("connected", onConnected);
      source.removeEventListener("job.updated", onJobUpdated);
      source.removeEventListener("alert.updated", onAlertUpdated);
      source.removeEventListener("error", onError);
      source.close();
      setSseConnected(false);
      if (sseRefreshTimerRef.current !== null) {
        window.clearTimeout(sseRefreshTimerRef.current);
        sseRefreshTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const hasRunning = jobs.some((j) => j.status === "running" || j.status === "stopping");
    if (!hasRunning) return;
    const intervalMs = sseConnected ? 15_000 : 3_000;
    const timer = window.setInterval(() => void refresh(), intervalMs);
    return () => window.clearInterval(timer);
  }, [jobs, refresh, sseConnected]);

  function openNewTemplateDialog(prefillCommand = "") {
    setEditingTemplate(null);
    setTplName("");
    setTplDescription("");
    setTplCommand(prefillCommand);
    setTplTagsText("");
    setTplEnv(environment);
    setTemplateDialogOpen(true);
  }

  function openEditTemplateDialog(tpl: JobTemplate) {
    setEditingTemplate(tpl);
    setTplName(tpl.name);
    setTplDescription(tpl.description);
    setTplCommand(tpl.command);
    setTplTagsText(tpl.tags.join(", "));
    setTplEnv(tpl.default_environment || "development");
    setTemplateDialogOpen(true);
  }

  async function saveTemplate(event: React.FormEvent) {
    event.preventDefault();
    if (!tplName.trim() || !tplCommand.trim() || tplBusy) return;
    setTplBusy(true);
    try {
      const payload = {
        name: tplName.trim(),
        description: tplDescription.trim(),
        command: tplCommand,
        tags: tplTagsText
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        default_environment: tplEnv,
      };
      const url = editingTemplate
        ? `/api/v1/job-templates/${encodeURIComponent(editingTemplate.id)}`
        : "/api/v1/job-templates";
      const response = await fetch(url, {
        method: editingTemplate ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not save template");
      toast.success(
        editingTemplate
          ? ar
            ? "تم تحديث القالب"
            : "Template updated"
          : ar
            ? "تم حفظ القالب"
            : "Template saved",
      );
      setTemplateDialogOpen(false);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not save template");
    } finally {
      setTplBusy(false);
    }
  }

  async function deleteTemplate(id: string) {
    try {
      const response = await fetch(`/api/v1/job-templates/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not delete template");
      toast.success(ar ? "تم حذف القالب" : "Template deleted");
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not delete template");
    }
  }

  async function startJob(event: React.FormEvent) {
    event.preventDefault();
    if (!command.trim() || jobBusy) return;
    const timeoutValue = Math.min(Math.max(Number.parseInt(timeoutSec, 10) || 60, 1), 60);

    if (multiMode) {
      const chosen = targetHostIds.filter((id) => hosts.some((host) => host.id === id));
      if (chosen.length === 0) {
        toast.error(ar ? "اختر جهازاً واحداً على الأقل" : "Select at least one target device");
        return;
      }
      setJobBusy(true);
      try {
        const response = await fetch("/api/v1/jobs/batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            host_ids: chosen,
            command,
            timeout_seconds: timeoutValue,
            environment,
          }),
        });
        const body = (await response.json().catch(() => ({}))) as {
          count?: number;
          jobs?: BackgroundJob[];
          error?: string;
        };
        if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
        toast.success(
          ar
            ? `تم تشغيل المهمة على ${body.count ?? chosen.length} جهاز`
            : `Started job across ${body.count ?? chosen.length} host(s)`,
        );
        setHistoryScope("all");
        if (body.jobs?.[0]?.id) setExpandedJobId(body.jobs[0].id);
        setConsoleTabs((prev) =>
          prev.map((tab) =>
            tab.id === activeTabId
              ? {
                  ...tab,
                  command: "",
                  history: [command, ...tab.history.filter((c) => c !== command)].slice(0, 30),
                  historyIndex: -1,
                  activeJobId: body.jobs?.[0]?.id ?? "",
                }
              : tab,
          ),
        );
        setCommand("");
        await refresh();
      } catch (reason) {
        toast.error(reason instanceof Error ? reason.message : "Could not start batch job");
      } finally {
        setJobBusy(false);
      }
      return;
    }

    if (!hostID) return;
    setJobBusy(true);
    try {
      const secretRefs = buildJobSecretRefs(selectedSecrets, eligibleSecrets);
      const response = await fetch("/api/v1/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host_id: hostID,
          command,
          timeout_seconds: timeoutValue,
          environment,
          secret_refs: secretRefs,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      toast.success(ar ? "تم تشغيل المهمة عن بُعد" : "Remote job started");
      setConsoleTabs((prev) =>
        prev.map((tab) =>
          tab.id === activeTabId
            ? {
                ...tab,
                command: "",
                selectedSecrets: {},
                history: [command, ...tab.history.filter((c) => c !== command)].slice(0, 30),
                historyIndex: -1,
                activeJobId: body.id ?? "",
              }
            : tab,
        ),
      );
      setCommand("");
      setSelectedSecrets({});
      if (body.id) setExpandedJobId(body.id);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not start job");
    } finally {
      setJobBusy(false);
    }
  }

  async function stopJob(id: string) {
    try {
      const response = await fetch(`/api/v1/jobs/${encodeURIComponent(id)}/stop`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not stop job");
      toast.info(ar ? "جارٍ إيقاف المهمة" : "Stopping job");
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not stop job");
    }
  }

  const activeTab = useMemo(
    () => consoleTabs.find((tab) => tab.id === activeTabId) ?? consoleTabs[0],
    [consoleTabs, activeTabId],
  );

  function saveActiveTabSnapshot(patch?: Partial<ConsoleTab>) {
    setConsoleTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTabId
          ? {
              ...tab,
              command,
              environment,
              timeoutSec,
              selectedSecrets,
              ...patch,
            }
          : tab,
      ),
    );
  }

  function switchConsoleTab(nextId: string) {
    if (nextId === activeTabId) return;
    const target = consoleTabs.find((tab) => tab.id === nextId);
    if (!target) return;
    saveActiveTabSnapshot();
    setActiveTabId(target.id);
    setCommand(target.command);
    setEnvironment(target.environment);
    setTimeoutSec(target.timeoutSec);
    setSelectedSecrets(target.selectedSecrets);
    if (target.activeJobId) setExpandedJobId(target.activeJobId);
  }

  function addConsoleTab() {
    const num = nextTabNumberRef.current++;
    const newId = `tab-${num}`;
    saveActiveTabSnapshot();
    const newTab: ConsoleTab = {
      id: newId,
      label: String(num),
      command: "",
      environment,
      timeoutSec: "60",
      selectedSecrets: {},
      history: activeTab?.history ?? [],
      historyIndex: -1,
      activeJobId: "",
    };
    setConsoleTabs((prev) => [...prev, newTab]);
    setActiveTabId(newId);
    setCommand("");
    setSelectedSecrets({});
  }

  function closeConsoleTab(tabId: string) {
    if (consoleTabs.length <= 1) return;
    const idx = consoleTabs.findIndex((tab) => tab.id === tabId);
    const remaining = consoleTabs.filter((tab) => tab.id !== tabId);
    setConsoleTabs(remaining);
    if (tabId === activeTabId) {
      const next = remaining[Math.max(0, idx - 1)];
      if (next) {
        setActiveTabId(next.id);
        setCommand(next.command);
        setEnvironment(next.environment);
        setTimeoutSec(next.timeoutSec);
        setSelectedSecrets(next.selectedSecrets);
      }
    }
  }

  function insertIntoCommand(snippet: string) {
    const el = commandInputRef.current;
    if (!el) {
      setCommand((prev) => (prev ? `${prev} ${snippet}` : snippet));
      return;
    }
    const start = el.selectionStart ?? command.length;
    const end = el.selectionEnd ?? command.length;
    const before = command.slice(0, start);
    const after = command.slice(end);
    const needsLeadingSpace =
      before.length > 0 && !/\s$/.test(before) && !snippet.startsWith(" ");
    const insertion = needsLeadingSpace ? ` ${snippet}` : snippet;
    const nextValue = `${before}${insertion}${after}`;
    setCommand(nextValue);
    window.requestAnimationFrame(() => {
      el.focus();
      const cursor = before.length + insertion.length;
      el.setSelectionRange(cursor, cursor);
    });
  }

  function recallHistory(direction: "up" | "down") {
    const tab = consoleTabs.find((item) => item.id === activeTabId);
    if (!tab || tab.history.length === 0) return;
    const nextIdx =
      direction === "up"
        ? Math.min(tab.historyIndex + 1, tab.history.length - 1)
        : Math.max(tab.historyIndex - 1, -1);
    const nextCmd = nextIdx === -1 ? "" : tab.history[nextIdx] ?? "";
    setCommand(nextCmd);
    setConsoleTabs((prev) =>
      prev.map((item) => (item.id === activeTabId ? { ...item, historyIndex: nextIdx } : item)),
    );
  }

  const activeRunningJob = useMemo(
    () =>
      jobs.find(
        (job) =>
          (job.id === activeTab?.activeJobId || job.host_id === hostID) &&
          (job.status === "running" || job.status === "stopping"),
      ) ?? null,
    [jobs, activeTab?.activeJobId, hostID],
  );

  const displayedJobs = useMemo(
    () => (historyScope === "all" || !hostID ? jobs : jobs.filter((j) => j.host_id === hostID)),
    [jobs, hostID, historyScope],
  );
  const activeAlerts = useMemo(
    () => alerts.filter((a) => a.status === "active"),
    [alerts],
  );

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="jobs"
        title={ar ? "المهام والتنبيهات" : "Background jobs & alerts"}
        description={
          ar
            ? "تشغيل أوامر محفوظة على جهاز واحد أو عدة أجهزة مع مستعرض ملفات بعيد وحقن آمن للأسرار"
            : "Run multi-tab remote command jobs with a live file explorer, Vault secret injection, and alert review"
        }
        hosts={hosts}
        hostID={hostID}
        selectedHost={selectedHost}
        locale={locale}
        loading={loading}
        onSelectHost={(next) => {
          setAlerts([]);
          setSelectedHostID(next);
        }}
        onRefresh={() => void refresh()}
        actions={
          hostID ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap xl:hidden"
                onClick={() => setMobileFilesOpen(true)}
              >
                <FolderOpen className="size-3.5" />
                <span>{ar ? "الملفات" : "Files"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant={desktopFilesOpen ? "secondary" : "outline"}
                className="hidden min-h-9 shrink-0 gap-1.5 whitespace-nowrap xl:inline-flex"
                onClick={() => setDesktopFilesOpen((prev) => !prev)}
              >
                <FolderOpen className="size-3.5" />
                <span>{ar ? "مستعرض الملفات" : "File explorer"}</span>
              </Button>
            </>
          ) : undefined
        }
      />

      {!hostID ? (
        <OperationNoHostState locale={locale} />
      ) : (
        <div
          className={
            desktopFilesOpen
              ? "grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]"
              : "grid min-w-0 items-start gap-4"
          }
        >
        <div
          className={
            desktopFilesOpen
              ? "grid min-w-0 gap-4 lg:grid-cols-12 xl:grid-cols-1"
              : "grid min-w-0 gap-4 lg:grid-cols-12"
          }
        >
          <div className={desktopFilesOpen ? "min-w-0 space-y-4 lg:col-span-7 xl:col-span-1" : "min-w-0 space-y-4 lg:col-span-7"}>
            <Card className="min-w-0 overflow-hidden rounded-2xl border-border bg-card shadow-none">
              <CardHeader className="gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Terminal className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{ar ? "تشغيل مهمة عن بُعد" : "Run remote command job"}</span>
                  </CardTitle>
                  <CardDescription>
                    {ar
                      ? "يتم تنفيذ الأمر مع تنقيح قيم الأسرار تلقائياً من المخرجات"
                      : "Executes remotely with secret redaction enforced on stored output"}
                  </CardDescription>
                </div>
                <div className="flex w-fit shrink-0 items-center gap-1 rounded-lg bg-muted/50 p-1">
                  <button
                    type="button"
                    onClick={() => setMultiMode(false)}
                    className={`min-h-10 shrink-0 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors sm:min-h-7 ${
                      !multiMode
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {ar ? "جهاز واحد" : "Single host"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMultiMode(true);
                      if (targetHostIds.length === 0 && hostID) {
                        setTargetHostIds([hostID]);
                      }
                    }}
                    className={`min-h-10 shrink-0 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors sm:min-h-7 ${
                      multiMode
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {ar ? "عدة أجهزة" : "Multi-host"}
                  </button>
                </div>
              </CardHeader>
              <CardContent className="min-w-0">
                <form onSubmit={(e) => void startJob(e)} className="min-w-0 space-y-3">
                  {multiMode && (
                    <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-medium">
                          <Server className="size-3.5 text-muted-foreground" />
                          {ar
                            ? `الأجهزة المستهدفة (${targetHostIds.length} محدد)`
                            : `Target hosts (${targetHostIds.length} selected)`}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px]"
                            onClick={() =>
                              setTargetHostIds(
                                Array.from(
                                  new Set([
                                    ...targetHostIds,
                                    ...filteredTargetHosts.map((h) => h.id),
                                  ]),
                                ).slice(0, 20),
                              )
                            }
                          >
                            {ar ? "تحديد المصفاة" : "Select visible"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 text-[11px]"
                            onClick={() => setTargetHostIds([])}
                          >
                            {ar ? "إلغاء الكل" : "Clear"}
                          </Button>
                        </div>
                      </div>

                      {(hostFolders.length > 0 || allHostTags.length > 0) && (
                        <div className="flex flex-wrap items-center gap-2">
                          {hostFolders.length > 0 && (
                            <Select
                              value={targetFolderFilter}
                              onValueChange={(value) => setTargetFolderFilter(value ?? "all")}
                            >
                              <SelectTrigger className="h-8 w-40 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="all">
                                  {ar ? "كل المجلدات" : "All folders"}
                                </SelectItem>
                                {hostFolders.map((folder) => (
                                  <SelectItem key={folder.id} value={folder.id}>
                                    {folder.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                          {allHostTags.length > 0 && (
                            <Select
                              value={targetTagFilter}
                              onValueChange={(value) => setTargetTagFilter(value ?? "all")}
                            >
                              <SelectTrigger className="h-8 w-36 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="all">
                                  {ar ? "كل الوسوم" : "All tags"}
                                </SelectItem>
                                {allHostTags.map((tag) => (
                                  <SelectItem key={tag} value={tag}>
                                    #{tag}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </div>
                      )}

                      <div className="grid max-h-44 gap-1.5 overflow-y-auto sm:grid-cols-2">
                        {filteredTargetHosts.map((host) => {
                          const checked = targetHostIds.includes(host.id);
                          return (
                            <label
                              key={host.id}
                              className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(next) => {
                                  setTargetHostIds((prev) => {
                                    if (next) {
                                      if (prev.includes(host.id) || prev.length >= 20) return prev;
                                      return [...prev, host.id];
                                    }
                                    return prev.filter((id) => id !== host.id);
                                  });
                                }}
                              />
                              <span className="min-w-0 flex-1 truncate">
                                <span className="font-medium">{host.name}</span>
                                {host.folder_id && folderNameById.get(host.folder_id) && (
                                  <span className="ms-1 text-[10px] text-muted-foreground">
                                    · {folderNameById.get(host.folder_id)}
                                  </span>
                                )}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {ar
                          ? "حد أقصى 20 جهازاً لكل دفعة. حقن الأسرار الخاصة بجهاز واحد متاح في وضع الجهاز الواحد."
                          : "Max 20 hosts per batch run. Per-host Vault secret binding is available in single-host mode."}
                      </p>
                    </div>
                  )}

                  <div className="flex items-center gap-1 overflow-x-auto border-b border-border pb-2">
                    <div
                      role="tablist"
                      aria-label={ar ? "تبويبات جلسات الأوامر" : "Command session tabs"}
                      className="flex min-w-0 items-center gap-1"
                    >
                      {consoleTabs.map((tab) => {
                        const selected = tab.id === activeTabId;
                        return (
                          <div
                            key={tab.id}
                            className={`flex shrink-0 items-center rounded-lg border text-xs transition-colors ${
                              selected
                                ? "border-border bg-background font-medium text-foreground shadow-xs"
                                : "border-transparent bg-muted/40 text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <button
                              type="button"
                              role="tab"
                              aria-selected={selected}
                              onClick={() => switchConsoleTab(tab.id)}
                              className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap px-2.5 sm:min-h-8"
                            >
                              <Terminal className="size-3 shrink-0" />
                              <span className="tabular-nums">
                                {ar ? `جلسة ${tab.label}` : `Session ${tab.label}`}
                              </span>
                            </button>
                            {consoleTabs.length > 1 && (
                              <button
                                type="button"
                                aria-label={ar ? `إغلاق جلسة ${tab.label}` : `Close session ${tab.label}`}
                                onClick={() => closeConsoleTab(tab.id)}
                                className="inline-flex min-h-10 min-w-8 items-center justify-center rounded-e-lg text-muted-foreground hover:text-foreground sm:min-h-8 sm:min-w-7"
                              >
                                <X className="size-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-10 shrink-0 rounded-lg sm:size-8"
                      aria-label={ar ? "فتح جلسة جديدة" : "New session tab"}
                      onClick={addConsoleTab}
                      disabled={consoleTabs.length >= 6}
                    >
                      <Plus className="size-3.5" />
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="job-command">{ar ? "الأمر" : "Command"}</Label>
                      {command.trim() && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-9 text-xs sm:min-h-7"
                          onClick={() => openNewTemplateDialog(command)}
                        >
                          <Bookmark className="size-3" data-icon="inline-start" />
                          {ar ? "حفظ كقالب" : "Save as template"}
                        </Button>
                      )}
                    </div>
                    <Textarea
                      ref={commandInputRef}
                      id="job-command"
                      dir="ltr"
                      rows={3}
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          void startJob(e as unknown as React.FormEvent);
                        } else if (e.key === "ArrowUp" && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
                          e.preventDefault();
                          recallHistory("up");
                        } else if (e.key === "ArrowDown" && e.currentTarget.selectionStart === command.length) {
                          e.preventDefault();
                          recallHistory("down");
                        }
                      }}
                      placeholder="uptime && df -h"
                      className="font-mono text-xs"
                    />
                    <div
                      aria-label={ar ? "شريط اختصارات ومفاتيح الأمر" : "Quick command modifier bar"}
                      className="flex min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-x-visible"
                    >
                      <button
                        type="button"
                        disabled={!activeRunningJob}
                        onClick={() => {
                          if (activeRunningJob) void stopJob(activeRunningJob.id);
                        }}
                        className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg border border-border bg-muted/40 px-2.5 font-mono text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-45 sm:min-h-8"
                      >
                        Ctrl+C
                      </button>
                      <button
                        type="button"
                        onClick={() => recallHistory("up")}
                        aria-label={ar ? "الأمر السابق" : "Previous command"}
                        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-foreground transition-colors hover:bg-muted sm:min-h-8 sm:min-w-8"
                      >
                        <ArrowUp className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => recallHistory("down")}
                        aria-label={ar ? "الأمر التالي" : "Next command"}
                        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-foreground transition-colors hover:bg-muted sm:min-h-8 sm:min-w-8"
                      >
                        <ArrowDown className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => commandInputRef.current?.blur()}
                        className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg border border-border bg-muted/40 px-2.5 font-mono text-xs text-foreground transition-colors hover:bg-muted sm:min-h-8"
                      >
                        Esc
                      </button>
                      <button
                        type="button"
                        onClick={() => insertIntoCommand("  ")}
                        className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg border border-border bg-muted/40 px-2.5 font-mono text-xs text-foreground transition-colors hover:bg-muted sm:min-h-8"
                      >
                        Tab
                      </button>
                      {["&&", "|", ">", "sudo", "ls -la", "tail -n 50"].map((token) => (
                        <button
                          key={token}
                          type="button"
                          dir="ltr"
                          onClick={() => insertIntoCommand(token)}
                          className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground transition-colors hover:bg-muted sm:min-h-8"
                        >
                          {token}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>{ar ? "بيئة الأسرار" : "Secret environment"}</Label>
                      <Select
                        value={environment}
                        onValueChange={(value) => {
                          setEnvironment(
                            (value as "development" | "staging" | "production") ?? "development",
                          );
                          setSelectedSecrets({});
                        }}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="development">development</SelectItem>
                          <SelectItem value="staging">staging</SelectItem>
                          <SelectItem value="production">production</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="job-timeout">
                        {ar ? "المهلة (ثوانٍ، حد أقصى 60)" : "Timeout (seconds, max 60)"}
                      </Label>
                      <Input
                        id="job-timeout"
                        type="number"
                        min={1}
                        max={60}
                        value={timeoutSec}
                        onChange={(e) => setTimeoutSec(e.target.value)}
                        className="h-9 font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  {!multiMode && eligibleSecrets.length > 0 && (
                    <div className="space-y-2 rounded-lg border border-border p-3">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <KeyRound className="size-3.5" />
                        {ar ? "حقن أسرار من الخزنة (اختياري)" : "Inject Vault secrets (optional)"}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {eligibleSecrets.map((secret) => {
                          const checked = Boolean(selectedSecrets[secret.id]);
                          const defaultEnvVar = secret.name.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
                          return (
                            <label
                              key={secret.id}
                              className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs"
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(next) => {
                                  setSelectedSecrets((prev) => {
                                    const copy = { ...prev };
                                    if (next) {
                                      copy[secret.id] = defaultEnvVar;
                                    } else {
                                      delete copy[secret.id];
                                    }
                                    return copy;
                                  });
                                }}
                              />
                              <span className="truncate font-mono">{secret.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      jobBusy || !command.trim() || (multiMode && targetHostIds.length === 0)
                    }
                  >
                    <Play className="size-3.5" />
                    {multiMode
                      ? ar
                        ? `تشغيل على ${targetHostIds.length} جهاز`
                        : `Run on ${targetHostIds.length} host(s)`
                      : ar
                        ? "تشغيل المهمة"
                        : "Run job"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="min-w-0 overflow-hidden rounded-2xl border-border bg-card shadow-none">
              <CardHeader className="gap-2 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-base">
                    {ar ? "سجل المهام" : "Job execution history"}
                  </CardTitle>
                  <CardDescription className="tabular-nums">
                    {displayedJobs.length} {ar ? "مهمة" : "job(s)"}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-1 rounded-lg bg-muted/50 p-1">
                  <button
                    type="button"
                    onClick={() => setHistoryScope("host")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      historyScope === "host"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {ar ? "هذا الجهاز" : "This host"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryScope("all")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      historyScope === "all"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {ar ? "الكل" : "All hosts"}
                  </button>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 p-4">
                {loading && jobs.length === 0 ? (
                  <div className="space-y-2">
                    <Skeleton className="h-14 w-full" />
                    <Skeleton className="h-14 w-full" />
                  </div>
                ) : displayedJobs.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {ar ? "لا توجد مهام مسجلة بعد." : "No background jobs recorded yet."}
                  </p>
                ) : (
                  displayedJobs.map((job) => {
                    const expanded = expandedJobId === job.id;
                    const running = job.status === "running";
                    return (
                      <div key={job.id} className="space-y-2 rounded-lg border border-border p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedJobId(expanded ? "" : job.id)}
                            className="min-w-0 flex-1 text-start"
                          >
                            <p className="truncate font-mono text-xs font-medium" dir="ltr">
                              {job.command}
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                              {historyScope === "all" && (
                                <span className="me-1.5 font-medium text-foreground">
                                  {hostNameById.get(job.host_id) ?? job.host_id.slice(0, 8)} ·
                                </span>
                              )}
                              {new Date(job.started_at).toLocaleString(ar ? "ar-EG" : "en-US")} · exit{" "}
                              {job.exit_code}
                            </p>
                          </button>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-medium ${
                                job.status === "finished"
                                  ? "text-[#10a37f]"
                                  : job.status === "failed"
                                    ? "text-destructive"
                                    : "text-muted-foreground"
                              }`}
                            >
                              {job.status}
                            </span>
                            {running && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 text-destructive"
                                onClick={() => void stopJob(job.id)}
                              >
                                <Square className="size-3" />
                                {ar ? "إيقاف" : "Stop"}
                              </Button>
                            )}
                          </div>
                        </div>
                        {expanded && (
                          <pre
                            className="max-h-56 overflow-auto rounded-md bg-muted p-2.5 font-mono text-xs leading-5"
                            dir="ltr"
                          >
                            {job.error || job.output || (ar ? "لا توجد مخرجات." : "No output recorded.")}
                          </pre>
                        )}
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </div>

          <div className={desktopFilesOpen ? "grid min-w-0 gap-4 lg:col-span-5 xl:col-span-1 xl:grid-cols-2" : "min-w-0 space-y-4 lg:col-span-5"}>
            <Card className="min-w-0 overflow-hidden rounded-2xl border-border bg-card shadow-none">
              <CardHeader className="gap-2 border-b border-border pb-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Bookmark className="size-4 text-muted-foreground" />
                      {ar ? "قوالب الأوامر المحفوظة" : "Saved job templates"}
                    </CardTitle>
                    <CardDescription className="tabular-nums">
                      {templates.length} {ar ? "قالب" : "template(s)"}
                    </CardDescription>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => openNewTemplateDialog("")}
                  >
                    <Plus className="size-3.5" data-icon="inline-start" />
                    {ar ? "جديد" : "New"}
                  </Button>
                </div>
                {templates.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="relative">
                      <Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" />
                      <Input
                        value={templateSearch}
                        onChange={(e) => setTemplateSearch(e.target.value)}
                        placeholder={ar ? "ابحث في القوالب…" : "Search templates…"}
                        className="h-8 ps-8 text-xs"
                      />
                    </div>
                    {allTemplateTags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setTemplateTagFilter("all")}
                          className={`rounded border px-2 py-0.5 text-[11px] transition-colors ${
                            templateTagFilter === "all"
                              ? "border-foreground bg-foreground text-background"
                              : "border-border text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {ar ? "الكل" : "All"}
                        </button>
                        {allTemplateTags.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() =>
                              setTemplateTagFilter(templateTagFilter === tag ? "all" : tag)
                            }
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                              templateTagFilter === tag
                                ? "border-foreground bg-foreground text-background"
                                : "border-border text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            #{tag}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-2 p-4">
                {filteredTemplates.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    {templates.length === 0
                      ? ar
                        ? "احفظ الأوامر المتكررة كقوالب لإعادة تشغيلها بسرعة."
                        : "Save recurring maintenance snippets here for one-click reuse."
                      : ar
                        ? "لا توجد قوالب مطابقة للتصفية."
                        : "No templates match this filter."}
                  </p>
                ) : (
                  filteredTemplates.map((tpl) => (
                    <div key={tpl.id} className="space-y-2 rounded-lg border border-border p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{tpl.name}</p>
                          {tpl.description && (
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {tpl.description}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={ar ? "تعديل القالب" : "Edit template"}
                            onClick={() => openEditTemplateDialog(tpl)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            aria-label={ar ? "حذف القالب" : "Delete template"}
                            onClick={() => void deleteTemplate(tpl.id)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                      <pre
                        className="max-h-20 overflow-hidden rounded bg-muted/60 px-2 py-1.5 font-mono text-[11px]"
                        dir="ltr"
                      >
                        {tpl.command}
                      </pre>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {tpl.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => {
                            setCommand(tpl.command);
                            setEnvironment(tpl.default_environment || "development");
                            toast.info(ar ? "تم تحميل القالب في المحرر" : "Template loaded into runner");
                          }}
                        >
                          {ar ? "تحميل" : "Load"}
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card className="min-w-0 overflow-hidden rounded-2xl border-border bg-card shadow-none">
              <CardHeader className="border-b border-border pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <BellRing className="size-4 text-muted-foreground" />
                  {ar ? "تنبيهات الموارد" : "Resource alerts"}
                </CardTitle>
                <CardDescription className="tabular-nums">
                  {activeAlerts.length} {ar ? "تنبيه نشط" : "active"} · {alerts.length}{" "}
                  {ar ? "إجمالي" : "total"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 p-4">
                {loading && alerts.length === 0 ? (
                  <div className="space-y-2">
                    <Skeleton className="h-14 w-full" />
                    <Skeleton className="h-14 w-full" />
                  </div>
                ) : alerts.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    {ar
                      ? "لا توجد تنبيهات مسجلة لهذا الجهاز."
                      : "No resource alert events recorded for this host."}
                  </p>
                ) : (
                  alerts.map((alert) => (
                    <div key={alert.id} className="space-y-1 rounded-lg border border-border p-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-medium uppercase">{alert.metric}</span>
                        <span
                          className={
                            alert.status === "active"
                              ? "font-medium text-amber-700 dark:text-amber-400"
                              : "font-medium text-[#10a37f]"
                          }
                        >
                          {alert.status}
                        </span>
                      </div>
                      <p className="text-xs text-foreground">{alert.message}</p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {new Date(alert.last_seen_at).toLocaleString(ar ? "ar-EG" : "en-US")}
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
        {desktopFilesOpen && (
          <aside className="hidden xl:sticky xl:top-20 xl:block">
            <RemoteFileExplorer
              key={hostID}
              hostID={hostID}
              hostName={selectedHost?.name}
              agentOnline={Boolean(selectedHost?.agent_online)}
              locale={locale}
              onInsertPath={(quotedPath) => insertIntoCommand(quotedPath)}
              onClose={() => setDesktopFilesOpen(false)}
            />
          </aside>
        )}
        </div>
      )}

      <Sheet open={mobileFilesOpen} onOpenChange={setMobileFilesOpen}>
        <SheetContent
          side={ar ? "left" : "right"}
          dir={ar ? "rtl" : "ltr"}
          showCloseButton={false}
          className="flex w-[min(100vw,26rem)] max-w-[100vw] flex-col gap-0 p-3 xl:hidden"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{ar ? "مستعرض الملفات البعيدة" : "Remote file explorer"}</SheetTitle>
            <SheetDescription>
              {ar ? "تصفح ملفات الجهاز وإدراج مسارها في الأمر" : "Browse remote files and insert quoted paths"}
            </SheetDescription>
          </SheetHeader>
          <RemoteFileExplorer
            key={hostID}
            hostID={hostID}
            hostName={selectedHost?.name}
            agentOnline={Boolean(selectedHost?.agent_online)}
            locale={locale}
            onInsertPath={(quotedPath) => {
              insertIntoCommand(quotedPath);
              setMobileFilesOpen(false);
            }}
            onClose={() => setMobileFilesOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <JobSchedulesSection
        locale={locale}
        hosts={hosts}
        templates={templates}
        liveSyncNonce={scheduleSyncNonce}
      />

      <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
        <DialogContent dir={ar ? "rtl" : "ltr"} className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingTemplate
                ? ar
                  ? "تعديل قالب الأمر"
                  : "Edit job template"
                : ar
                  ? "قالب أمر جديد"
                  : "New job template"}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? "أنشئ مقتطف أمر قابل لإعادة الاستخدام مع وسوم لتنظيمه."
                : "Create a reusable command snippet organized with tags."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void saveTemplate(e)} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="tpl-name">{ar ? "الاسم" : "Name"}</Label>
              <Input
                id="tpl-name"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                maxLength={80}
                required
                placeholder={ar ? "فحص المساحة والحاويات" : "Disk & Docker health check"}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-desc">{ar ? "الوصف (اختياري)" : "Description (optional)"}</Label>
              <Input
                id="tpl-desc"
                value={tplDescription}
                onChange={(e) => setTplDescription(e.target.value)}
                maxLength={300}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-cmd">{ar ? "الأمر" : "Command"}</Label>
              <Textarea
                id="tpl-cmd"
                rows={4}
                dir="ltr"
                required
                value={tplCommand}
                onChange={(e) => setTplCommand(e.target.value)}
                placeholder="df -h && uptime"
                className="font-mono text-xs"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="tpl-tags">{ar ? "الوسوم (مفصولة بفاصلة)" : "Tags (comma-separated)"}</Label>
                <Input
                  id="tpl-tags"
                  dir="ltr"
                  value={tplTagsText}
                  onChange={(e) => setTplTagsText(e.target.value)}
                  placeholder="health, disk, daily"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{ar ? "البيئة الافتراضية" : "Default environment"}</Label>
                <Select
                  value={tplEnv}
                  onValueChange={(value) =>
                    setTplEnv(
                      (value as "development" | "staging" | "production") ?? "development",
                    )
                  }
                >
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="development">development</SelectItem>
                    <SelectItem value="staging">staging</SelectItem>
                    <SelectItem value="production">production</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setTemplateDialogOpen(false)}
                disabled={tplBusy}
              >
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button
                type="submit"
                disabled={tplBusy || !tplName.trim() || !tplCommand.trim()}
              >
                {tplBusy ? (ar ? "جارٍ الحفظ…" : "Saving…") : (ar ? "حفظ القالب" : "Save template")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
