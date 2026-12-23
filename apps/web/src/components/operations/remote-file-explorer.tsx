"use client";

import { useEffect, useState } from "react";
import {
  ArrowUp,
  Copy,
  FileText,
  Folder,
  FolderOpen,
  RefreshCw,
  TerminalSquare,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatFileSize,
  normalizeClientRemotePath,
  parentRemotePath,
  quotePosixPath,
} from "@/lib/remote-files";

type RemoteEntry = {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  mode: string;
  mod_time: string | null;
};

type FilePreview = {
  path: string;
  content: string;
  sha256: string;
  size_bytes: number;
  is_binary: boolean;
};

type RemoteFileExplorerProps = {
  hostID: string;
  hostName?: string;
  agentOnline: boolean;
  locale: "ar" | "en";
  onInsertPath: (quotedPath: string) => void;
  onClose?: () => void;
};

export function RemoteFileExplorer({
  hostID,
  hostName,
  agentOnline,
  locale,
  onInsertPath,
  onClose,
}: RemoteFileExplorerProps) {
  const ar = locale === "ar";
  const [currentPath, setCurrentPath] = useState(".");
  const [pathDraft, setPathDraft] = useState(".");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [offlineError, setOfflineError] = useState(false);

  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    if (!hostID || !agentOnline) return;
    let cancelled = false;
    const controller = new AbortController();

    async function loadDirectory() {
      setLoading(true);
      setError("");
      setOfflineError(false);
      try {
        const res = await fetch(
          `/api/v1/hosts/${encodeURIComponent(hostID)}/files?path=${encodeURIComponent(currentPath)}`,
          { cache: "no-store", signal: controller.signal },
        );
        const body = (await res.json().catch(() => ({}))) as {
          path?: string;
          entries?: RemoteEntry[];
          error?: string;
          message?: string;
        };
        if (cancelled) return;
        if (res.status === 503) {
          setOfflineError(true);
          setEntries([]);
          setError(
            body.message ||
              body.error ||
              (ar ? "عميل Agent غير متصل حالياً." : "Connector Agent is currently offline."),
          );
          return;
        }
        if (!res.ok) {
          setEntries([]);
          setError(
            body.message ||
              body.error ||
              (ar ? "تعذر قراءة المجلد البعيد." : "Could not list remote directory."),
          );
          return;
        }
        setEntries(Array.isArray(body.entries) ? body.entries : []);
      } catch (reason) {
        if (cancelled || (reason instanceof Error && reason.name === "AbortError")) return;
        setEntries([]);
        setError(
          reason instanceof Error
            ? reason.message
            : ar
              ? "تعذر الاتصال بالجهاز."
              : "Could not reach device.",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadDirectory();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [hostID, agentOnline, currentPath, reloadNonce, ar]);

  function navigateTo(raw: string) {
    try {
      const normalized = normalizeClientRemotePath(raw);
      setPreview(null);
      setPreviewError("");
      setCurrentPath(normalized);
      setPathDraft(normalized);
    } catch {
      toast.error(ar ? "مسار غير صالح أو غير مسموح به" : "Invalid or disallowed remote path");
    }
  }

  async function inspectFile(entry: RemoteEntry) {
    if (!hostID) return;
    setPreviewLoading(true);
    setPreviewError("");
    setPreview(null);
    try {
      const res = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/files/content?path=${encodeURIComponent(entry.path)}`,
        { cache: "no-store" },
      );
      const body = (await res.json().catch(() => ({}))) as Partial<FilePreview> & {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setPreviewError(
          body.message ||
            body.error ||
            (ar ? "تعذر قراءة الملف." : "Could not read file preview."),
        );
        return;
      }
      setPreview({
        path: body.path ?? entry.path,
        content: typeof body.content === "string" ? body.content : "",
        sha256: typeof body.sha256 === "string" ? body.sha256 : "",
        size_bytes: typeof body.size_bytes === "number" ? body.size_bytes : entry.size,
        is_binary: Boolean(body.is_binary),
      });
    } catch (reason) {
      setPreviewError(
        reason instanceof Error
          ? reason.message
          : ar
            ? "تعذر تحميل المعاينة."
            : "Failed to load file preview.",
      );
    } finally {
      setPreviewLoading(false);
    }
  }

  async function copyPath(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(ar ? "تم نسخ المسار" : "Path copied");
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  }

  const canGoUp = currentPath !== "." && currentPath !== "/";

  return (
    <div className="flex h-full min-h-[26rem] flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
            <h3 className="truncate text-sm font-semibold text-foreground">
              {ar ? "مستعرض الملفات البعيدة" : "Remote files"}
            </h3>
          </div>
          {hostName && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {hostName} · {agentOnline ? (ar ? "متصل" : "Online") : ar ? "غير متصل" : "Offline"}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10 sm:size-8"
            disabled={!agentOnline || loading}
            aria-label={ar ? "تحديث الملفات" : "Refresh files"}
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-10 sm:size-8"
              aria-label={ar ? "إغلاق مستعرض الملفات" : "Close file explorer"}
              onClick={onClose}
            >
              <X className="size-4" />
            </Button>
          )}
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          navigateTo(pathDraft);
        }}
        className="flex items-center gap-1.5 border-b border-border bg-muted/20 px-3 py-2"
      >
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-10 shrink-0 sm:size-8"
          disabled={!agentOnline || !canGoUp}
          aria-label={ar ? "المجلد الأعلى" : "Parent directory"}
          onClick={() => navigateTo(parentRemotePath(currentPath))}
        >
          <ArrowUp className="size-3.5" />
        </Button>
        <Input
          dir="ltr"
          value={pathDraft}
          onChange={(e) => setPathDraft(e.target.value)}
          disabled={!agentOnline}
          placeholder="."
          aria-label={ar ? "المسار البعيد" : "Remote path"}
          className="h-10 min-w-0 flex-1 font-mono text-xs sm:h-8"
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          className="min-h-10 shrink-0 px-2.5 text-xs sm:min-h-8"
          disabled={!agentOnline || loading}
        >
          {ar ? "انتقال" : "Go"}
        </Button>
      </form>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!agentOnline ? (
          <div className="flex flex-col items-center justify-center gap-2 px-5 py-12 text-center">
            <WifiOff className="size-6 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">
              {ar ? "عميل Agent غير متصل" : "Connector Agent is offline"}
            </p>
            <p className="max-w-xs text-xs leading-5 text-muted-foreground">
              {ar
                ? "شغّل خدمة Agent على هذا الجهاز لاستعراض الملفات ومعاينتها عبر القناة الآمنة."
                : "Start the outbound Agent on this host to browse directories and inspect file previews securely."}
            </p>
          </div>
        ) : loading && entries.length === 0 ? (
          <div className="space-y-2 p-3">
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center gap-2.5 px-5 py-10 text-center">
            {offlineError ? (
              <WifiOff className="size-5 text-muted-foreground" />
            ) : (
              <Folder className="size-5 text-destructive" />
            )}
            <p className="text-xs leading-5 text-destructive" role="alert">
              {error}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-10 sm:min-h-8"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              {ar ? "إعادة المحاولة" : "Retry"}
            </Button>
          </div>
        ) : entries.length === 0 ? (
          <div className="px-5 py-12 text-center text-xs text-muted-foreground">
            {ar ? "هذا المجلد فارغ." : "This directory is empty."}
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {entries.map((entry) => {
              const selected = preview?.path === entry.path;
              return (
                <li key={entry.path}>
                  <div className="flex items-center gap-1 px-2 py-1 hover:bg-muted/40">
                    <button
                      type="button"
                      onClick={() => {
                        if (entry.is_dir) navigateTo(entry.path);
                        else void inspectFile(entry);
                      }}
                      className={`flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-start transition-colors sm:min-h-9 ${
                        selected ? "bg-muted font-medium" : ""
                      }`}
                    >
                      {entry.is_dir ? (
                        <Folder className="size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <FileText className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" dir="ltr">
                        {entry.name}
                      </span>
                      {!entry.is_dir && (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground" dir="ltr">
                          {formatFileSize(entry.size)}
                        </span>
                      )}
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-10 shrink-0 text-muted-foreground hover:text-foreground sm:size-7"
                      aria-label={ar ? `إدراج مسار ${entry.name}` : `Insert path ${entry.name}`}
                      title={ar ? "إدراج في المحرر" : "Insert path into command"}
                      onClick={() => {
                        try {
                          onInsertPath(quotePosixPath(entry.path));
                          toast.success(ar ? "تم إدراج المسار في المحرر" : "Path inserted");
                        } catch {
                          toast.error(ar ? "مسار غير صالح" : "Invalid path");
                        }
                      }}
                    >
                      <TerminalSquare className="size-3.5" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(previewLoading || previewError || preview) && (
        <div className="border-t border-border bg-muted/20 p-3">
          {previewLoading ? (
            <Skeleton className="h-24 w-full rounded-lg" />
          ) : previewError ? (
            <p className="text-xs text-destructive" role="alert">
              {previewError}
            </p>
          ) : preview ? (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs font-medium text-foreground" dir="ltr">
                    {preview.path}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-muted-foreground" dir="ltr">
                    {formatFileSize(preview.size_bytes)}
                    {preview.sha256 ? ` · ${preview.sha256.slice(0, 12)}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-9 sm:size-7"
                    aria-label={ar ? "نسخ المسار" : "Copy path"}
                    onClick={() => void copyPath(preview.path)}
                  >
                    <Copy className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-9 px-2 text-xs sm:min-h-7"
                    onClick={() => onInsertPath(quotePosixPath(preview.path))}
                  >
                    {ar ? "إدراج" : "Insert"}
                  </Button>
                </div>
              </div>
              {preview.is_binary ? (
                <p className="rounded-lg border border-border bg-background px-3 py-2 text-xs text-muted-foreground">
                  {ar
                    ? "ملف ثنائي — تم تعطيل المعاينة النصية."
                    : "Binary file — text preview disabled."}
                </p>
              ) : (
                <pre
                  dir="ltr"
                  className="max-h-44 overflow-auto rounded-lg border border-border bg-background p-2.5 font-mono text-[11px] leading-5 text-foreground"
                >
                  {preview.content || (ar ? "(ملف فارغ)" : "(empty file)")}
                </pre>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
