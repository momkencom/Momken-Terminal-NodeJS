"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, Clock, Loader2, Play, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { GatewayScope } from "@/lib/mcp-gateway-types";

interface ToolOption {
  namespaced_name: string;
  upstream_slug?: string;
  description?: string;
}

interface TestToolResponse {
  http_status: number;
  latency_ms: number;
  tool_name: string;
  trace_id: string | null;
  verdict: string;
  policy_decision: string | null;
  status: string | null;
  payload: Record<string, unknown> | null;
}

export function ToolTesterPanel({
  gatewayId,
  tools,
  ar,
  onCompleted,
}: {
  gatewayId: string;
  tools: ToolOption[];
  ar: boolean;
  onCompleted?: () => void;
}) {
  const [selectedTool, setSelectedTool] = useState(tools[0]?.namespaced_name ?? "momken__list_devices");
  const [argsJson, setArgsJson] = useState("{}");
  const [scopes, setScopes] = useState<GatewayScope[]>(["read", "write", "exec"]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [upgradeUrl, setUpgradeUrl] = useState<string | null>(null);
  const [result, setResult] = useState<TestToolResponse | null>(null);

  const effectiveTool =
    tools.length > 0 && !tools.some((t) => t.namespaced_name === selectedTool)
      ? tools[0].namespaced_name
      : selectedTool;

  async function runTest() {
    setRunning(true);
    setError(null);
    setUpgradeUrl(null);
    let parsedArgs: Record<string, unknown> = {};
    try {
      const candidate = JSON.parse(argsJson || "{}");
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsedArgs = candidate as Record<string, unknown>;
      } else {
        throw new Error(ar ? "يجب أن تكون المعاملات كائن JSON." : "Arguments must be a JSON object.");
      }
    } catch (err) {
      setRunning(false);
      setError(err instanceof Error ? err.message : ar ? "JSON غير صالح" : "Invalid JSON");
      return;
    }

    try {
      const res = await fetch(
        `/api/v1/mcp/gateway/gateways/${encodeURIComponent(gatewayId)}/test-tool`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tool_name: effectiveTool,
            arguments: parsedArgs,
            scopes,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const rpcErrData = data?.error?.data;
        if (rpcErrData?.code === "PLAN_RATE_LIMIT_EXCEEDED" || data?.code === "PLAN_QUOTA_EXCEEDED") {
          setUpgradeUrl(rpcErrData?.upgrade_url || data?.upgrade_url || "/settings/billing");
        }
        setError(data?.error?.message || data?.message || `HTTP ${res.status}`);
        setResult(null);
        return;
      }
      setResult(data as TestToolResponse);
      const rpcErrData = (data as TestToolResponse)?.payload?.error as
        | { data?: { code?: string; upgrade_url?: string } }
        | undefined;
      if (rpcErrData?.data?.code === "PLAN_RATE_LIMIT_EXCEEDED") {
        setUpgradeUrl(rpcErrData.data.upgrade_url || "/settings/billing");
      }
      onCompleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : ar ? "فشل تنفيذ الاختبار" : "Test execution failed");
    } finally {
      setRunning(false);
    }
  }

  const rpcResultObj = result?.payload?.result as { isError?: boolean } | undefined;
  const isSuccess = Boolean(
    result &&
      result.http_status < 400 &&
      !result.payload?.error &&
      !rpcResultObj?.isError &&
      result.verdict !== "upstream_error" &&
      result.verdict !== "denied_policy" &&
      result.verdict !== "blocked_firewall",
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {ar ? "اختبار أدوات MCP مباشرة" : "Live MCP Tool Tester"}
        </CardTitle>
        <CardDescription>
          {ar
            ? "نفّذ أي أداة مجمّعة عبر البوابة مع قياس زمن الاستجابة وعرض رقم التتبع وقرار السياسة."
            : "Invoke any aggregated tool directly through the gateway to inspect latency, trace ID, policy verdict, and formatted JSON output."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <div className="space-y-1.5">
            <Label>{ar ? "الأداة" : "Tool"}</Label>
            <Select
              value={effectiveTool}
              onValueChange={(v) => {
                if (v) setSelectedTool(v);
              }}
            >
              <SelectTrigger className="w-full font-mono text-xs" dir="ltr">
                <SelectValue>{effectiveTool}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {tools.slice(0, 250).map((t) => (
                  <SelectItem key={t.namespaced_name} value={t.namespaced_name}>
                    <span className="font-mono text-xs">{t.namespaced_name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>{ar ? "نطاقات الصلاحية (Scopes)" : "Caller Scopes"}</Label>
            <div className="flex flex-wrap gap-2">
              {(["read", "write", "exec"] as const).map((scope) => {
                const active = scopes.includes(scope);
                return (
                  <Button
                    key={scope}
                    type="button"
                    size="xs"
                    variant={active ? "default" : "outline"}
                    onClick={() =>
                      setScopes((prev) =>
                        prev.includes(scope)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== scope)
                            : prev
                          : [...prev, scope],
                      )
                    }
                  >
                    {scope}
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tool-tester-args">{ar ? "معاملات JSON" : "Arguments (JSON)"}</Label>
            <Textarea
              id="tool-tester-args"
              dir="ltr"
              rows={6}
              value={argsJson}
              onChange={(e) => setArgsJson(e.target.value)}
              className="font-mono text-xs"
              placeholder="{}"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive space-y-2">
              <p>{error}</p>
              {upgradeUrl && (
                <Button size="xs" variant="outline" nativeButton={false} render={<Link href={upgradeUrl} />}>
                  {ar ? "ترقية الباقة" : "Upgrade Plan"}
                  <ArrowUpRight className="size-3" />
                </Button>
              )}
            </div>
          )}

          <Button onClick={() => void runTest()} disabled={running || !effectiveTool}>
            {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
            {running ? (ar ? "جارٍ التنفيذ…" : "Running…") : ar ? "تشغيل الاختبار" : "Run Test"}
          </Button>
        </div>

        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <Label>{ar ? "نتيجة الاستدعاء" : "Execution Result"}</Label>
            {result && (
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-muted-foreground" dir="ltr">
                <span className={isSuccess ? "inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400" : "inline-flex items-center gap-1 text-amber-600 dark:text-amber-400"}>
                  {isSuccess ? <CheckCircle2 className="size-3.5" /> : <ShieldAlert className="size-3.5" />}
                  HTTP {result.http_status} · {result.verdict}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="size-3" />
                  {result.latency_ms} ms
                </span>
                {result.trace_id && <span>{result.trace_id}</span>}
              </div>
            )}
          </div>
          {upgradeUrl && result && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              <span>{ar ? "تم الوصول إلى حد معدل الباقة." : "Subscription rate limit reached."}</span>
              <Button size="xs" variant="outline" nativeButton={false} render={<Link href={upgradeUrl} />}>
                {ar ? "ترقية الباقة" : "Upgrade Plan"}
                <ArrowUpRight className="size-3" />
              </Button>
            </div>
          )}
          <pre
            dir="ltr"
            className="min-h-64 max-h-96 w-full overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs"
          >
            {result
              ? JSON.stringify(result.payload, null, 2)
              : ar
                ? "// اختر أداة واضغط تشغيل الاختبار لعرض الاستجابة هنا…"
                : "// Select a tool and click Run Test to inspect live output, trace ID, and latency…"}
          </pre>
        </div>
      </CardContent>
    </Card>
  );
}
