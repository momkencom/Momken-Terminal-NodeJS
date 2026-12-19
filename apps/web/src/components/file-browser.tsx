/* eslint-disable @next/next/no-img-element */
"use client";

import { usesAgentTransport } from "@/lib/device-connections";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Code2,
  Download,
  HardDrive,
  Eye,
  File,
  FilePlus,
  Folder,
  FolderPlus,
  FolderOpen,
  Home,
  LayoutGrid,
  List,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Server,
  X,
  Trash2,
  Upload,
  Link2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MonacoFileEditor } from "@/components/monaco-file-editor";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { useTheme } from "next-themes";
import { previewKind } from "@/lib/editor-language";

type Host = {
  id: string;
  name: string;
  hostname: string;
  username: string;
  connection_type?: "ssh" | "agent" | "hybrid";
  agent_online?: boolean;
};
type Entry = {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified_at: string;
};
type Locale = "ar" | "en";
type Action = "mkdir" | "rename" | "mkfile" | null;
type EditorState = { entry: Entry; content: string; version: string };
type PreviewState = { entry: Entry; url: string; kind: "image" | "pdf" } | null;
const labels = {
  en: {
    title: "Remote files",
    description:
      "Browse, edit, and manage files over verified SSH or outbound Agent connections.",
    host: "Device",
    choose: "Select a device",
    refresh: "Refresh",
    name: "Name",
    size: "Size",
    modified: "Modified",
    directory: "Folder",
    file: "File",
    empty: "This directory is empty.",
    selectHost: "Choose a saved host to browse its files.",
    error: "Could not load remote files",
    trust:
      "Direct SSH requires a trusted host key; Agent devices must be online.",
    newFolder: "New folder",
    newFile: "New file",
    upload: "Upload",
    download: "Download",
    shareLink: "Create one-time link",
    linkCreated: "One-time download link copied.",
    linkExpiry: "Link validity",
    rename: "Rename",
    remove: "Delete",
    folderName: "Folder name",
    fileName: "File name",
    newName: "New name",
    cancel: "Cancel",
    create: "Create",
    save: "Save",
    deleteConfirm: "Delete this item?",
    deleteDesc: "This operation cannot be undone.",
    failed: "Operation failed",
    done: "Operation completed",
    uploadLimit:
      "Maximum upload size is 200 MiB per file for both Agent and SSH devices.",
    edit: "Edit",
    editorTitle: "Text editor",
    editorHint:
      "UTF-8 text files up to 2 MiB. Each save creates a server-side backup.",
    conflict: "This file changed remotely. Reload before saving.",
    saved: "File saved; backup created.",
    saving: "Saving…",
    reload: "Reload file",
    preview: "Preview",
    close: "Close",
    searchPlaceholder: "Search files in folder...",
    viewGrid: "Grid view",
    viewTable: "List view",
    noMatches: "No files match your search.",
    itemsCount: "items",
    dragDropHint: "Drag and drop files here to upload",
  },
  ar: {
    title: "الملفات البعيدة",
    description: "تصفح وتحرير وإدارة الملفات عبر SSH موثّق أو اتصال Agent صادر.",
    host: "الجهاز",
    choose: "اختر جهازاً",
    refresh: "تحديث",
    name: "الاسم",
    size: "الحجم",
    modified: "آخر تعديل",
    directory: "مجلد",
    file: "ملف",
    empty: "هذا المجلد فارغ.",
    selectHost: "اختر خادماً محفوظاً لتصفح ملفاته.",
    error: "تعذر تحميل الملفات البعيدة",
    trust: "يتطلب SSH المباشر مفتاحاً موثوقاً، ويجب أن يكون جهاز Agent متصلاً.",
    newFolder: "مجلد جديد",
    newFile: "ملف جديد",
    upload: "رفع ملف",
    download: "تنزيل",
    shareLink: "إنشاء رابط تنزيل لمرة واحدة",
    linkCreated: "تم نسخ رابط التنزيل لمرة واحدة.",
    linkExpiry: "صلاحية الرابط",
    rename: "إعادة تسمية",
    remove: "حذف",
    folderName: "اسم المجلد",
    fileName: "اسم الملف",
    newName: "الاسم الجديد",
    cancel: "إلغاء",
    create: "إنشاء",
    save: "حفظ",
    deleteConfirm: "هل تريد حذف هذا العنصر؟",
    deleteDesc: "لا يمكن التراجع عن هذه العملية.",
    failed: "فشلت العملية",
    done: "اكتملت العملية",
    uploadLimit:
      "الحد الأقصى لرفع الملفات 200 ميجابايت لكل ملف عبر Agent وSSH.",
    edit: "تحرير",
    editorTitle: "محرر النصوص",
    editorHint:
      "ملفات UTF-8 حتى 2 ميجابايت. ينشئ كل حفظ نسخة احتياطية على الخادم.",
    conflict: "تم تعديل الملف على الخادم. أعد تحميله قبل الحفظ.",
    saved: "تم حفظ الملف وإنشاء نسخة احتياطية.",
    saving: "جارٍ الحفظ…",
    reload: "إعادة تحميل الملف",
    preview: "معاينة",
    close: "إغلاق",
    searchPlaceholder: "البحث في المجلد الحالي...",
    viewGrid: "عرض الشبكة",
    viewTable: "عرض القائمة",
    noMatches: "لا توجد ملفات تطابق البحث.",
    itemsCount: "عنصر",
    dragDropHint: "اسحب الملفات وأفلتها هنا للرفع",
  },
};
function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024,
    index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  return `${value.toFixed(1)} ${units[index]}`;
}

export function FileBrowser({
  hosts,
  locale,
  onBack,
  initialHostID = "",
  initialPath = ".",
  standalone = false,
}: {
  hosts: Host[];
  locale: Locale;
  onBack?: () => void;
  initialHostID?: string;
  initialPath?: string;
  standalone?: boolean;
}) {
  const t = labels[locale];
  const [hostID, setHostID] = useState(initialHostID);
  const [remotePath, setRemotePath] = useState(initialPath || ".");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [action, setAction] = useState<Action>(null);
  const [target, setTarget] = useState<Entry | null>(null);
  const [name, setName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Entry | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorTabs, setEditorTabs] = useState<EditorState[]>([]);
  const [preview, setPreview] = useState<PreviewState>(null);
  const [linkExpiryMinutes, setLinkExpiryMinutes] = useState(30);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  const [searchQuery, setSearchQuery] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const { resolvedTheme } = useTheme();
  const selectedHost = hosts.find((host) => host.id === hostID);
  const parts = useMemo(
    () => (remotePath === "." ? [] : remotePath.split("/").filter(Boolean)),
    [remotePath],
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, searchQuery]);

  const stats = useMemo(() => {
    let dirs = 0;
    let files = 0;
    let totalBytes = 0;
    for (const e of entries) {
      if (e.is_dir) {
        dirs++;
      } else {
        files++;
        totalBytes += e.size;
      }
    }
    return { dirs, files, totalBytes };
  }, [entries]);
  const load = useCallback(
    async (id: string, pathValue: string) => {
      if (!id) return;
      setLoading(true);
      setError("");
      try {
        const response = await fetch(
          `/api/v1/hosts/${encodeURIComponent(id)}/files?path=${encodeURIComponent(pathValue)}`,
          { cache: "no-store" },
        );
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? t.error);
        setRemotePath(result.path);
        setEntries(result.entries ?? []);
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : t.error;
        setError(message);
        setEntries([]);
        toast.error(t.error, { description: message });
      } finally {
        setLoading(false);
      }
    },
    [t.error],
  );
  useEffect(() => {
    if (!initialHostID) return;
    const nextPath = initialPath && initialPath.trim() ? initialPath.trim() : ".";
    void Promise.resolve().then(() => {
      setHostID(initialHostID);
      setRemotePath(nextPath);
      void load(initialHostID, nextPath);
    });
  }, [initialHostID, initialPath, load]);

  function goTo(next: string) {
    setRemotePath(next);
    setSearchQuery("");
    void load(hostID, next);
  }
  function parentPath() {
    if (!parts.length) return;
    goTo(
      parts.slice(0, -1).join("/") || (remotePath.startsWith("/") ? "/" : "."),
    );
  }
  function openAction(next: Exclude<Action, null>, entry?: Entry) {
    setTarget(entry ?? null);
    setName(next === "rename" ? (entry?.name ?? "") : "");
    setAction(next);
  }
  async function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hostID || !name.trim()) return;
    setBusy(true);
    try {
      if (action === "mkfile") {
        const fullFilePath = `${remotePath === "." ? "" : remotePath.replace(/\/$/, "")}/${name.trim()}`.replace(
          /^\//,
          remotePath.startsWith("/") ? "/" : "",
        );
        const data = new FormData();
        data.append("path", remotePath);
        data.append("file", new globalThis.File([""], name.trim(), { type: "text/plain" }));
        const response = await fetch(
          `/api/v1/hosts/${encodeURIComponent(hostID)}/files/upload`,
          { method: "POST", body: data },
        );
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error ?? t.failed);
        toast.success(t.done);
        setAction(null);
        await load(hostID, remotePath);
        void openEditor({
          name: name.trim(),
          path: fullFilePath,
          is_dir: false,
          size: 0,
          modified_at: new Date().toISOString(),
        });
        return;
      }

      const endpoint = action === "mkdir" ? "mkdir" : "rename";
      const payload =
        action === "mkdir"
          ? {
              path: `${remotePath === "." ? "" : remotePath.replace(/\/$/, "")}/${name.trim()}`.replace(
                /^\//,
                remotePath.startsWith("/") ? "/" : "",
              ),
            }
          : {
              old_path: target?.path,
              new_path: `${target?.path.slice(0, target?.path.lastIndexOf("/") + 1) ?? ""}${name.trim()}`,
            };
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/files/${endpoint}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? t.failed);
      toast.success(t.done);
      setAction(null);
      await load(hostID, remotePath);
    } catch (reason) {
      toast.error(t.failed, {
        description: reason instanceof Error ? reason.message : t.failed,
      });
    } finally {
      setBusy(false);
    }
  }
  async function uploadFile(file?: globalThis.File) {
    if (!file || !hostID) return;
    const limit = 200 * 1024 * 1024;
    if (file.size > limit) {
      toast.error(t.uploadLimit);
      return;
    }
    const data = new FormData();
    data.append("path", remotePath);
    data.append("file", file);
    setBusy(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/files/upload`,
        { method: "POST", body: data },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? t.failed);
      toast.success(t.done);
      await load(hostID, remotePath);
    } catch (reason) {
      toast.error(t.failed, {
        description: reason instanceof Error ? reason.message : t.failed,
      });
    } finally {
      setBusy(false);
      if (uploadRef.current) uploadRef.current.value = "";
    }
  }
  async function downloadFile(entry: Entry) {
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/files/download?path=${encodeURIComponent(entry.path)}`,
      );
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error ?? t.failed);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = entry.name;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      toast.error(t.failed, {
        description: reason instanceof Error ? reason.message : t.failed,
      });
    }
  }
  async function createShareLink(entry: Entry) {
    if (!hostID || busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/hosts/${encodeURIComponent(hostID)}/files/share-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: entry.path, expires_minutes: linkExpiryMinutes }),
      });
      const result = await response.json().catch(() => ({})) as { url?: string; error?: string; expires_at?: string };
      if (!response.ok || !result.url) throw new Error(result.error ?? t.failed);
      await navigator.clipboard.writeText(result.url);
      toast.success(t.linkCreated, { description: result.expires_at ? new Date(result.expires_at).toLocaleString(locale === "ar" ? "ar-YE" : "en-US") : undefined });
    } catch (reason) {
      toast.error(t.failed, { description: reason instanceof Error ? reason.message : t.failed });
    } finally { setBusy(false); }
  }

  async function openEditor(entry: Entry) {
    setEditorLoading(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/files/edit?path=${encodeURIComponent(entry.path)}`,
        { cache: "no-store" },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? t.failed);
      const next = {
        entry,
        content: result.content ?? "",
        version: result.version,
      };
      setEditorTabs((current) =>
        current.some((tab) => tab.entry.path === entry.path)
          ? current.map((tab) => (tab.entry.path === entry.path ? next : tab))
          : [...current, next],
      );
      setEditor(next);
    } catch (reason) {
      toast.error(t.failed, {
        description: reason instanceof Error ? reason.message : t.failed,
      });
    } finally {
      setEditorLoading(false);
    }
  }
  async function saveEditor() {
    if (!editor) return;
    setEditorSaving(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/files/edit`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path: editor.entry.path,
            version: editor.version,
            content: editor.content,
          }),
        },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? t.failed);
      const updated = { ...editor, version: result.version };
      setEditor(updated);
      setEditorTabs((current) =>
        current.map((tab) =>
          tab.entry.path === editor.entry.path ? updated : tab,
        ),
      );
      toast.success(t.saved, { description: result.backup });
      await load(hostID, remotePath);
    } catch (reason) {
      toast.error(t.failed, {
        description: reason instanceof Error ? reason.message : t.failed,
      });
    } finally {
      setEditorSaving(false);
    }
  }
  async function previewFile(entry: Entry) {
    const kind = previewKind(entry.name);
    if (!kind) return;
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/files/download?path=${encodeURIComponent(entry.path)}`,
      );
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error ?? t.failed);
      }
      const blob = await response.blob();
      if (blob.size > 25 * 1024 * 1024)
        throw new Error("Preview exceeds 25 MiB");
      const url = URL.createObjectURL(blob);
      setPreview((current) => {
        if (current) URL.revokeObjectURL(current.url);
        return { entry, url, kind };
      });
    } catch (reason) {
      toast.error(t.failed, {
        description: reason instanceof Error ? reason.message : t.failed,
      });
    }
  }
  function closePreview() {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  }
  function closeEditorTab(filePath: string) {
    setEditorTabs((current) => {
      const next = current.filter((tab) => tab.entry.path !== filePath);
      if (editor?.entry.path === filePath) setEditor(next[0] ?? null);
      return next;
    });
  }
  async function deleteFile() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/files?path=${encodeURIComponent(deleteTarget.path)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error ?? t.failed);
      }
      toast.success(t.done);
      setDeleteTarget(null);
      await load(hostID, remotePath);
    } catch (reason) {
      toast.error(t.failed, {
        description: reason instanceof Error ? reason.message : t.failed,
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      className={
        standalone
          ? "flex flex-col min-h-[750px] overflow-hidden rounded-xl border bg-card p-3 sm:p-5"
          : "fixed inset-0 z-50 flex flex-col overflow-hidden rounded-none border-0 bg-background p-2 sm:p-4"
      }
    >
      <CardHeader className="shrink-0 gap-4 border-b bg-card sm:flex-row sm:items-center sm:justify-between pb-4">
        <div className="flex min-w-0 items-center gap-3">
          {onBack && (
            <Button
              type="button"
              size="icon"
              variant="outline"
              onClick={onBack}
              aria-label={locale === "ar" ? "رجوع للأجهزة" : "Back to devices"}
            >
              <ArrowLeft className="size-4" />
            </Button>
          )}
          <div className="min-w-0 space-y-1">
            <CardTitle>{t.title}</CardTitle>
            <CardDescription>{t.description}</CardDescription>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full min-w-48 sm:w-64">
            <Select
              value={hostID}
              onValueChange={(value) => {
                const next = value ?? "";
                setHostID(next);
                setRemotePath(".");
                setEntries([]);
                setError("");
                if (next) void load(next, ".");
              }}
            >
              <SelectTrigger aria-label={t.host}>
                <SelectValue placeholder={t.choose} />
              </SelectTrigger>
              <SelectContent>
                {hosts.map((host) => (
                  <SelectItem key={host.id} value={host.id}>
                    {host.name} ·{" "}
                    {usesAgentTransport(host) ? "Agent" : host.hostname}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            size="icon"
            aria-label={t.refresh}
            disabled={!hostID || loading || busy}
            onClick={() => void load(hostID, remotePath)}
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </CardHeader>
      <CardContent
        className={`min-h-0 flex-1 space-y-4 overflow-auto pt-4 transition-colors ${
          isDragging ? "ring-2 ring-primary ring-offset-2 bg-primary/5" : ""
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) void uploadFile(dropped);
        }}
      >
        {!hostID ? (
          <Empty className="min-h-64 border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Server className="size-5" />
              </EmptyMedia>
              <EmptyTitle>
                {hosts.length
                  ? t.selectHost
                  : locale === "ar"
                    ? "أضف خادماً أولاً."
                    : "Add a device first."}
              </EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            {/* Breadcrumb Navigation Bar */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2"
                onClick={() => goTo(".")}
                aria-label={locale === "ar" ? "مجلد المستخدم" : "User home"}
              >
                <Home className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2"
                onClick={() => goTo("/")}
                aria-label={locale === "ar" ? "جذر نظام الملفات" : "Filesystem root"}
              >
                <HardDrive className="size-3.5" />
                <span className="text-xs">/</span>
              </Button>
              {parts.map((part, index) => (
                <span
                  key={`${index}-${part}`}
                  className="flex items-center gap-1 text-muted-foreground"
                >
                  <span>/</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-1.5 text-foreground"
                    onClick={() =>
                      goTo(
                        `${remotePath.startsWith("/") ? "/" : ""}${parts.slice(0, index + 1).join("/")}`,
                      )
                    }
                  >
                    {part}
                  </Button>
                </span>
              ))}
              <Badge
                variant="outline"
                className="ms-auto max-w-full truncate font-mono text-xs"
              >
                {remotePath}
              </Badge>
            </div>

            {/* Actions & Search Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || loading}
                  onClick={() => openAction("mkdir")}
                >
                  <FolderPlus className="size-4" />
                  {t.newFolder}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || loading}
                  onClick={() => openAction("mkfile")}
                >
                  <FilePlus className="size-4" />
                  {t.newFile}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || loading}
                  onClick={() => uploadRef.current?.click()}
                >
                  <Upload className="size-4" />
                  {t.upload}
                </Button>
                <Input
                  ref={uploadRef}
                  type="file"
                  className="hidden"
                  onChange={(event) => void uploadFile(event.target.files?.[0])}
                />
                <label className="flex items-center gap-2 text-xs text-muted-foreground ms-2">
                  {t.linkExpiry}
                  <select
                    aria-label={t.linkExpiry}
                    value={linkExpiryMinutes}
                    onChange={(event) => setLinkExpiryMinutes(Number(event.target.value))}
                    className="h-8 rounded-lg border bg-background px-2 text-xs"
                  >
                    <option value={30}>30 min</option>
                    <option value={60}>1 hour</option>
                    <option value={120}>2 hours</option>
                    <option value={1440}>24 hours</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative w-44 sm:w-56">
                  <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                  <Input
                    placeholder={t.searchPlaceholder}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-8 ps-8 text-xs"
                    aria-label={t.searchPlaceholder}
                  />
                  {searchQuery && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setSearchQuery("")}
                      className="absolute end-1.5 top-1/2 -translate-y-1/2 size-5"
                      aria-label={locale === "ar" ? "مسح" : "Clear"}
                    >
                      <X className="size-3" />
                    </Button>
                  )}
                </div>

                <div className="flex items-center rounded-lg border bg-muted/40 p-0.5">
                  <Button
                    size="icon-xs"
                    variant={viewMode === "table" ? "secondary" : "ghost"}
                    onClick={() => setViewMode("table")}
                    aria-label={t.viewTable}
                    title={t.viewTable}
                  >
                    <List className="size-3.5" />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant={viewMode === "grid" ? "secondary" : "ghost"}
                    onClick={() => setViewMode("grid")}
                    aria-label={t.viewGrid}
                    title={t.viewGrid}
                  >
                    <LayoutGrid className="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="space-y-2">
                {[1, 2, 3, 4].map((n) => (
                  <Skeleton key={n} className="h-11 w-full" />
                ))}
              </div>
            ) : error ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
                {error}
                <p className="mt-2 text-xs">{t.trust}</p>
              </div>
            ) : viewMode === "grid" ? (
              /* Grid View */
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                  {parts.length > 0 && (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={parentPath}
                      onKeyDown={(e) => e.key === "Enter" && parentPath()}
                      className="group flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-card/60 p-4 text-center cursor-pointer hover:bg-accent/40 hover:border-primary/50 transition-colors"
                    >
                      <div className="grid size-11 place-items-center rounded-lg bg-muted text-muted-foreground group-hover:text-foreground">
                        <FolderOpen className="size-5" />
                      </div>
                      <span className="text-xs font-medium">..</span>
                    </div>
                  )}

                  {filteredEntries.map((entry) => (
                    <div
                      key={entry.path}
                      role="button"
                      tabIndex={0}
                      onClick={() => entry.is_dir && goTo(entry.path)}
                      onKeyDown={(e) => e.key === "Enter" && entry.is_dir && goTo(entry.path)}
                      className={`group relative flex flex-col justify-between rounded-xl border bg-card p-3 text-start transition-all hover:shadow-sm ${
                        entry.is_dir
                          ? "cursor-pointer hover:border-primary/50 hover:bg-accent/20"
                          : "hover:border-border"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div
                          className={`grid size-9 place-items-center rounded-lg ${
                            entry.is_dir
                              ? "bg-primary/10 text-primary"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {entry.is_dir ? (
                            <Folder className="size-4" />
                          ) : (
                            <File className="size-4" />
                          )}
                        </div>
                        {!entry.is_dir && (
                          <Badge variant="outline" className="font-mono text-[10px] px-1 py-0">
                            {entry.name.split(".").pop()?.toUpperCase() || "BIN"}
                          </Badge>
                        )}
                      </div>

                      <div className="my-2 min-w-0">
                        <p className="truncate text-xs font-medium" title={entry.name}>
                          {entry.name}
                        </p>
                        <p className="text-[11px] tabular-nums text-muted-foreground">
                          {entry.is_dir ? t.directory : formatSize(entry.size)}
                        </p>
                      </div>

                      {/* Quick action buttons on card footer */}
                      <div
                        className="flex items-center justify-end gap-1 pt-1 border-t border-border/40"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {!entry.is_dir && previewKind(entry.name) && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.preview}
                            title={t.preview}
                            onClick={() => void previewFile(entry)}
                          >
                            <Eye className="size-3.5" />
                          </Button>
                        )}
                        {!entry.is_dir && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.edit}
                            title={t.edit}
                            onClick={() => void openEditor(entry)}
                          >
                            <Code2 className="size-3.5" />
                          </Button>
                        )}
                        {!entry.is_dir && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.download}
                            title={t.download}
                            onClick={() => void downloadFile(entry)}
                          >
                            <Download className="size-3.5" />
                          </Button>
                        )}
                        {!entry.is_dir && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.shareLink}
                            title={t.shareLink}
                            disabled={busy}
                            onClick={() => void createShareLink(entry)}
                          >
                            <Link2 className="size-3.5" />
                          </Button>
                        )}
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={t.rename}
                          title={t.rename}
                          onClick={() => openAction("rename", entry)}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          aria-label={t.remove}
                          title={t.remove}
                          onClick={() => setDeleteTarget(entry)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                {!filteredEntries.length && (
                  <Empty className="border-0 py-8">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <FolderOpen className="size-5" />
                      </EmptyMedia>
                      <EmptyTitle>{searchQuery ? t.noMatches : t.empty}</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                )}
              </div>
            ) : (
              /* Table View */
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.name}</TableHead>
                    <TableHead className="w-24">{t.size}</TableHead>
                    <TableHead className="hidden sm:table-cell">
                      {t.modified}
                    </TableHead>
                    <TableHead className="w-24">
                      {locale === "ar" ? "النوع" : "Type"}
                    </TableHead>
                    <TableHead className="w-32" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {parts.length > 0 && (
                    <TableRow className="cursor-pointer" onClick={parentPath}>
                      <TableCell className="font-medium">
                        <span className="flex items-center gap-2">
                          <span className="grid size-7 place-items-center rounded-md bg-muted">
                            <FolderOpen className="size-4 text-muted-foreground" />
                          </span>
                          ..
                        </span>
                      </TableCell>
                      <TableCell>—</TableCell>
                      <TableCell className="hidden sm:table-cell">—</TableCell>
                      <TableCell>—</TableCell>
                      <TableCell />
                    </TableRow>
                  )}
                  {filteredEntries.map((entry) => (
                    <TableRow
                      key={entry.path}
                      className={entry.is_dir ? "cursor-pointer" : ""}
                      onClick={() => entry.is_dir && goTo(entry.path)}
                    >
                      <TableCell>
                        <span className="flex items-center gap-2">
                          <span className="grid size-7 place-items-center rounded-md bg-muted">
                            {entry.is_dir ? (
                              <Folder className="size-4 text-primary" />
                            ) : (
                              <File className="size-4 text-muted-foreground" />
                            )}
                          </span>
                          <span className="truncate font-medium">
                            {entry.name}
                          </span>
                        </span>
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {entry.is_dir ? "—" : formatSize(entry.size)}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell text-xs tabular-nums text-muted-foreground">
                        {new Date(entry.modified_at).toLocaleString(
                          locale === "ar" ? "ar-YE" : "en-US",
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">
                          {entry.is_dir ? t.directory : t.file}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div
                          className="flex items-center justify-end gap-1"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {!entry.is_dir && previewKind(entry.name) && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={t.preview}
                              title={t.preview}
                              onClick={() => void previewFile(entry)}
                            >
                              <Eye />
                            </Button>
                          )}
                          {!entry.is_dir && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={t.edit}
                              title={t.edit}
                              onClick={() => void openEditor(entry)}
                            >
                              <Code2 />
                            </Button>
                          )}
                          {!entry.is_dir && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={t.download}
                              title={t.download}
                              onClick={() => void downloadFile(entry)}
                            >
                              <Download />
                            </Button>
                          )}
                          {!entry.is_dir && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={t.shareLink}
                              title={t.shareLink}
                              disabled={busy}
                              onClick={() => void createShareLink(entry)}
                            >
                              <Link2 />
                            </Button>
                          )}
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.rename}
                            title={t.rename}
                            onClick={() => openAction("rename", entry)}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            aria-label={t.remove}
                            title={t.remove}
                            onClick={() => setDeleteTarget(entry)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {!filteredEntries.length && (
                    <TableRow>
                      <TableCell colSpan={5} className="p-3">
                        <Empty className="border-0 py-8">
                          <EmptyHeader>
                            <EmptyMedia variant="icon">
                              <FolderOpen className="size-5" />
                            </EmptyMedia>
                            <EmptyTitle>{searchQuery ? t.noMatches : t.empty}</EmptyTitle>
                          </EmptyHeader>
                        </Empty>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}

            {/* Directory Summary Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
              <div className="flex items-center gap-3 tabular-nums">
                <span>
                  {stats.dirs} {t.directory}
                </span>
                <span>•</span>
                <span>
                  {stats.files} {t.file}
                </span>
                <span>•</span>
                <span>{formatSize(stats.totalBytes)}</span>
              </div>
              {selectedHost && (
                <span>
                  {usesAgentTransport(selectedHost)
                    ? selectedHost.name + " · Agent File System"
                    : selectedHost.username +
                      "@" +
                      selectedHost.hostname +
                      " · SFTP"}
                </span>
              )}
            </div>
          </>
        )}
      </CardContent>
      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) closePreview();
        }}
      >
        <DialogContent className="flex max-h-[92vh] w-[min(96vw,1100px)] flex-col sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{preview?.entry.name}</DialogTitle>
            <DialogDescription>{preview?.entry.path}</DialogDescription>
          </DialogHeader>
          {preview?.kind === "image" && (
            <div className="grid min-h-64 flex-1 place-items-center overflow-auto rounded-md bg-muted/30 p-2">
              <img
                src={preview.url}
                alt={preview.entry.name}
                className="max-h-[68vh] max-w-full object-contain"
              />
            </div>
          )}
          {preview?.kind === "pdf" && (
            <iframe
              src={preview.url}
              title={preview.entry.name}
              className="h-[70vh] w-full rounded-md border"
            />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={closePreview}>
              {t.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={editor !== null || editorLoading}
        onOpenChange={(open) => {
          if (!open && !editorSaving) {
            setEditor(null);
          }
        }}
      >
        <DialogContent className="flex max-h-[92vh] w-[min(96vw,1100px)] flex-col sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>
              {t.editorTitle}
              {editor ? ` · ${editor.entry.name}` : ""}
            </DialogTitle>
            <DialogDescription>{t.editorHint}</DialogDescription>
          </DialogHeader>
          {editorLoading ? (
            <Skeleton className="h-[55vh] w-full" />
          ) : (
            editor && (
              <>
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate font-mono">
                    {editor.entry.path}
                  </span>
                  <Badge variant="outline">
                    {formatSize(
                      new TextEncoder().encode(editor.content).length,
                    )}{" "}
                    · {editor.entry.name.split(".").pop()?.toUpperCase()}
                  </Badge>
                </div>
                <div className="flex min-w-0 items-center gap-1 overflow-x-auto border-b pb-1">
                  {editorTabs.map((tab) => (
                    <div
                      key={tab.entry.path}
                      className={`flex shrink-0 items-center gap-1 rounded-t-md border px-2 py-1.5 text-xs ${editor.entry.path === tab.entry.path ? "bg-muted" : "bg-background"}`}
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditor(tab)}
                        className="h-7 max-w-36 truncate px-1.5"
                      >
                        {tab.entry.name}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`${t.close} ${tab.entry.name}`}
                        onClick={() => closeEditorTab(tab.entry.path)}
                      >
                        <X className="size-3" />
                      </Button>
                    </div>
                  ))}
                </div>
                <MonacoFileEditor
                  filename={editor.entry.name}
                  value={editor.content}
                  onChange={(value) => {
                    const updated = { ...editor, content: value };
                    setEditor(updated);
                    setEditorTabs((current) =>
                      current.map((tab) =>
                        tab.entry.path === updated.entry.path ? updated : tab,
                      ),
                    );
                  }}
                  locale={locale}
                  theme={resolvedTheme === "dark" ? "dark" : "light"}
                />
              </>
            )
          )}
          <DialogFooter className="flex-row justify-between">
            <Button
              type="button"
              variant="outline"
              disabled={!editor || editorSaving}
              onClick={() => editor && void openEditor(editor.entry)}
            >
              {t.reload}
            </Button>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditor(null)}
              >
                {t.cancel}
              </Button>
              <Button
                type="button"
                disabled={!editor || editorSaving}
                onClick={() => void saveEditor()}
              >
                <Save className="size-4" />
                {editorSaving ? t.saving : t.save}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {action === "mkdir"
                ? t.newFolder
                : action === "mkfile"
                  ? t.newFile
                  : t.rename}
            </DialogTitle>
            <DialogDescription>
              {action === "mkdir"
                ? t.folderName
                : action === "mkfile"
                  ? t.fileName
                  : t.newName}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void submitAction(event)}
            className="space-y-4"
          >
            <Input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={255}
              required
              aria-label={
                action === "mkdir"
                  ? t.folderName
                  : action === "mkfile"
                    ? t.fileName
                    : t.newName
              }
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAction(null)}
              >
                {t.cancel}
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                {busy
                  ? t.save
                  : action === "mkdir" || action === "mkfile"
                    ? t.create
                    : t.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmActionDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={t.deleteConfirm}
        description={(deleteTarget?.name ?? "") + " — " + t.deleteDesc}
        cancelLabel={t.cancel}
        confirmLabel={t.remove}
        onConfirm={() => void deleteFile()}
        busy={busy}
      />
    </Card>
  );
}
