"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  Download,
  Pause,
  Play,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  downloadName: string;
  locale: "ar" | "en";
  fetchLogs: (tail: number) => Promise<string>;
};

const INTERVAL_OPTIONS = [
  { value: "0", labelEn: "Polling off", labelAr: "بدون تحديث تلقائي" },
  { value: "2000", labelEn: "Every 2s", labelAr: "كل 2 ث" },
  { value: "5000", labelEn: "Every 5s", labelAr: "كل 5 ث" },
  { value: "10000", labelEn: "Every 10s", labelAr: "كل 10 ث" },
  { value: "30000", labelEn: "Every 30s", labelAr: "كل 30 ث" },
] as const;

const TAIL_OPTIONS = [60, 120, 200, 300] as const;

function safeFilename(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "service";
}

function classifyLogLine(line: string): "error" | "warn" | "normal" {
  const lower = line.toLowerCase();
  if (
    lower.includes("error") ||
    lower.includes("fatal") ||
    lower.includes("panic") ||
    lower.includes("exception") ||
    lower.includes("failed")
  ) {
    return "error";
  }
  if (lower.includes("warn") || lower.includes("deprecated") || lower.includes("timeout")) {
    return "warn";
  }
  return "normal";
}

export function LiveLogDialog({
  open,
  onOpenChange,
  title,
  downloadName,
  locale,
  fetchLogs,
}: Props) {
  const ar = locale === "ar";
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [tail, setTail] = useState<number>(120);
  const [intervalMs, setIntervalMs] = useState<number>(5000);
  const [paused, setPaused] = useState(false);
  const [search, setSearch] = useState("");
  const [lastUpdated, setLastUpdated] = useState<string>("");

  const fetchLogsRef = useRef(fetchLogs);
  useEffect(() => {
    fetchLogsRef.current = fetchLogs;
  }, [fetchLogs]);

  const loadOnce = useCallback(async (requestedTail: number) => {
    setLoading(true);
    setError("");
    try {
      const next = await fetchLogsRef.current(requestedTail);
      setContent(next);
      setLastUpdated(new Date().toLocaleTimeString(ar ? "ar-EG" : "en-US"));
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : ar
            ? "تعذر تحميل السجلات"
            : "Could not load logs",
      );
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const next = await fetchLogsRef.current(tail);
        if (!cancelled) {
          setContent(next);
          setError("");
          setLastUpdated(new Date().toLocaleTimeString(ar ? "ar-EG" : "en-US"));
        }
      } catch (reason) {
        if (!cancelled) {
          setError(
            reason instanceof Error
              ? reason.message
              : ar
                ? "تعذر تحميل السجلات"
                : "Could not load logs",
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, tail, ar]);

  useEffect(() => {
    if (!open || paused || intervalMs <= 0) return;
    const timer = window.setInterval(() => {
      void loadOnce(tail);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [open, paused, intervalMs, tail, loadOnce]);

  const allLines = useMemo(() => (content ? content.split("\n") : []), [content]);
  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allLines;
    return allLines.filter((line) => line.toLowerCase().includes(q));
  }, [allLines, search]);

  async function handleCopy() {
    const text = filteredLines.join("\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(ar ? "تم نسخ السجلات" : "Logs copied");
    } catch {
      toast.error(ar ? "تعذر نسخ السجلات" : "Could not copy logs");
    }
  }

  function handleDownload() {
    const text = filteredLines.join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    a.href = url;
    a.download = `${safeFilename(downloadName)}-${stamp}.log`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir={ar ? "rtl" : "ltr"}
        className="max-h-[90dvh] overflow-hidden sm:max-w-4xl"
      >
        <DialogHeader>
          <DialogTitle dir="ltr" className="truncate text-start">
            {title}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
            <span>
              {ar
                ? `عرض ${filteredLines.length} من ${allLines.length} سطر`
                : `Showing ${filteredLines.length} of ${allLines.length} lines`}
            </span>
            {lastUpdated && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {ar ? "آخر تحديث" : "Updated"} {lastUpdated}
                </span>
              </>
            )}
            {intervalMs > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className={paused ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}>
                  {paused
                    ? ar
                      ? "متوقف مؤقتاً"
                      : "Paused"
                    : ar
                      ? `مباشر (${intervalMs / 1000}ث)`
                      : `Live (${intervalMs / 1000}s)`}
                </span>
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-44 flex-1">
            <Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={ar ? "تصفية السطور…" : "Filter lines…"}
              className="h-9 pe-8 ps-8 text-xs"
              dir="ltr"
            />
            {search && (
              <button
                type="button"
                aria-label={ar ? "مسح البحث" : "Clear filter"}
                onClick={() => setSearch("")}
                className="absolute end-2 top-2.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <Select
            value={String(tail)}
            onValueChange={(value) => setTail(Number(value) || 120)}
          >
            <SelectTrigger className="h-9 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TAIL_OPTIONS.map((count) => (
                <SelectItem key={count} value={String(count)}>
                  {ar ? `${count} سطر` : `${count} lines`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={String(intervalMs)}
            onValueChange={(value) => {
              const next = Number(value);
              setIntervalMs(Number.isFinite(next) ? next : 0);
              if (next > 0) setPaused(false);
            }}
          >
            <SelectTrigger className="h-9 w-36 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INTERVAL_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {ar ? opt.labelAr : opt.labelEn}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            disabled={intervalMs <= 0}
            onClick={() => setPaused((prev) => !prev)}
          >
            {paused ? (
              <Play className="size-3.5" data-icon="inline-start" />
            ) : (
              <Pause className="size-3.5" data-icon="inline-start" />
            )}
            {paused ? (ar ? "استئناف" : "Resume") : (ar ? "إيقاف مؤقت" : "Pause")}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            disabled={loading}
            onClick={() => void loadOnce(tail)}
          >
            <RefreshCw
              className={`size-3.5 ${loading ? "animate-spin" : ""}`}
              data-icon="inline-start"
            />
            {ar ? "تحديث" : "Refresh"}
          </Button>
        </div>

        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        <div
          className="max-h-[54dvh] min-h-48 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-5"
          dir="ltr"
        >
          {filteredLines.length === 0 ? (
            <p className="py-8 text-center text-muted-foreground">
              {loading
                ? ar
                  ? "جارٍ تحميل السجلات…"
                  : "Loading logs…"
                : search
                  ? ar
                    ? "لا توجد سطور مطابقة للبحث."
                    : "No log lines match your filter."
                  : ar
                    ? "لا توجد سجلات متاحة."
                    : "No log output returned."}
            </p>
          ) : (
            filteredLines.map((line, index) => {
              const level = classifyLogLine(line);
              const colorClass =
                level === "error"
                  ? "text-destructive"
                  : level === "warn"
                    ? "text-amber-700 dark:text-amber-400"
                    : "text-foreground";
              return (
                <div
                  key={`${index}-${line.slice(0, 16)}`}
                  className={`whitespace-pre-wrap break-all ${colorClass}`}
                >
                  {line || " "}
                </div>
              );
            })
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={filteredLines.length === 0}
              onClick={() => void handleCopy()}
            >
              <Copy className="size-3.5" data-icon="inline-start" />
              {ar ? "نسخ" : "Copy"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={filteredLines.length === 0}
              onClick={handleDownload}
            >
              <Download className="size-3.5" data-icon="inline-start" />
              {ar ? "تحميل .log" : "Download .log"}
            </Button>
          </div>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {ar ? "إغلاق" : "Close"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
