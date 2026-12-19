"use client";

import { useCallback, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileCode2,
  LoaderCircle,
  Network,
  Radar,
  RefreshCw,
  Rocket,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type DiscoveredService = {
  id: string;
  name: string;
  port: number;
  protocol: "tcp" | "udp";
  bound_address: string;
  process_name?: string;
  pid?: number;
  container_name?: string;
  container_image?: string;
  is_proxied: boolean;
  proxy_domain?: string;
  proxy_upstream?: string;
  category: "web" | "database" | "control_plane" | "api" | "cache" | "custom";
};

type DiscoveryResponse = {
  collected_at: string;
  services: DiscoveredService[];
  total_listening: number;
  proxied_count: number;
  unproxied_count: number;
};

export function ProxyHubPanel({
  hostID,
  locale,
}: {
  hostID: string;
  locale: "ar" | "en";
}) {
  const ar = locale === "ar";
  const [data, setData] = useState<DiscoveryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [selected, setSelected] = useState<DiscoveredService | null>(null);
  const [domain, setDomain] = useState("");
  const [upstreamHost, setUpstreamHost] = useState("127.0.0.1");
  const [maxBodySize, setMaxBodySize] = useState("50M");
  const [websocket, setWebsocket] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [snippet, setSnippet] = useState<{ config: string; suggestedFileName: string } | null>(null);
  const [confirmDeploy, setConfirmDeploy] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployResult, setDeployResult] = useState<{
    ok: boolean;
    status: "deployed" | "rolled_back" | "reload_failed" | "error";
    rolled_back: boolean;
    file_path: string;
    output: string;
  } | null>(null);

  const discover = useCallback(async () => {
    if (!hostID) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/proxy-hub/discovery`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as DiscoveryResponse & {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error || body.message || (ar ? "تعذر اكتشاف الخدمات" : "Service discovery failed"));
      }
      setData(body);
    } catch (reason) {
      setData(null);
      setError(reason instanceof Error ? reason.message : ar ? "تعذر اكتشاف الخدمات" : "Service discovery failed");
    } finally {
      setLoading(false);
    }
  }, [hostID, ar]);

  function openGenerator(service: DiscoveredService) {
    setSelected(service);
    setDomain(service.proxy_domain?.split(" ")[0] || "");
    setUpstreamHost("127.0.0.1");
    setMaxBodySize("50M");
    setWebsocket(true);
    setSnippet(null);
    setDeployResult(null);
    setConfirmDeploy(false);
  }

  async function executeDeploy() {
    if (!selected || !hostID) return;
    setDeploying(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/proxy-hub/deploy`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: domain.trim(),
            port: selected.port,
            upstream_host: upstreamHost.trim(),
            websocket,
            max_body_size: maxBodySize.trim(),
          }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: "deployed" | "rolled_back" | "reload_failed" | "error";
        rolled_back?: boolean;
        file_path?: string;
        output?: string;
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error || body.message || `HTTP ${response.status}`);
      }
      const nextResult = {
        ok: Boolean(body.ok),
        status: body.status ?? "error",
        rolled_back: Boolean(body.rolled_back),
        file_path: body.file_path ?? "",
        output: body.output ?? "",
      };
      setDeployResult(nextResult);
      setConfirmDeploy(false);
      if (nextResult.ok) {
        toast.success(ar ? "تم النشر وإعادة تحميل Nginx بنجاح" : "Deployed and reloaded Nginx");
        void discover();
      } else if (nextResult.rolled_back) {
        toast.error(
          ar
            ? "فشل nginx -t وتم التراجع تلقائياً"
            : "nginx -t failed — changes were rolled back automatically",
        );
      } else {
        toast.error(ar ? "تعذر إكمال النشر" : "Nginx deploy did not complete");
      }
    } catch (reason) {
      setConfirmDeploy(false);
      toast.error(ar ? "فشل النشر" : "Deploy failed", {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setDeploying(false);
    }
  }

  async function submitGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !hostID) return;
    setGenerating(true);
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(hostID)}/proxy-hub/generate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: domain.trim(),
            port: selected.port,
            upstream_host: upstreamHost.trim(),
            max_body_size: maxBodySize.trim(),
            websocket,
          }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        config?: string;
        suggestedFileName?: string;
        error?: string;
        message?: string;
      };
      if (!response.ok || !body.config) {
        throw new Error(body.error || body.message || (ar ? "تعذر إنشاء الإعداد" : "Could not generate snippet"));
      }
      setSnippet({
        config: body.config,
        suggestedFileName: body.suggestedFileName || `${domain.trim()}.conf`,
      });
    } catch (reason) {
      toast.error(ar ? "تعذر إنشاء إعداد Nginx" : "Failed to generate Nginx config", {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setGenerating(false);
    }
  }

  async function copyConfig() {
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet.config);
      toast.success(ar ? "تم نسخ إعداد Nginx" : "Nginx snippet copied");
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  }

  return (
    <Card className="shadow-none" dir={ar ? "rtl" : "ltr"}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Radar className="size-4 text-primary" />
            <CardTitle className="text-base">
              {ar ? "اكتشاف الخدمات التلقائي (Proxy Hub)" : "Proxy Hub auto-discovery"}
            </CardTitle>
          </div>
          <CardDescription>
            {ar
              ? "اكتشف المنافذ المستمعة وحاويات Docker على الجهاز وقارنها بمسارات Nginx لإنشاء إعدادات reverse proxy جاهزة للنسخ."
              : "Scan listening ports and Docker containers on this device, compare them against Nginx routes, and generate validated reverse-proxy snippets."}
          </CardDescription>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={!hostID || loading}
          onClick={() => void discover()}
          className="gap-2"
        >
          {loading ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          {data
            ? ar ? "إعادة الفحص" : "Rescan"
            : ar ? "اكتشاف الخدمات" : "Discover services"}
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : error ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {error}
          </div>
        ) : !data ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-8 text-center">
            <Network className="size-6 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              {ar
                ? "اضغط «اكتشاف الخدمات» لفحص المنافذ والخدمات النشطة على هذا الجهاز."
                : "Click “Discover services” to scan listening ports and Docker containers on this device."}
            </p>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">
                  {ar ? "المنافذ المستمعة" : "Listening services"}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{data.total_listening}</p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">
                  {ar ? "مربوطة بـ Nginx" : "Proxied in Nginx"}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-600">
                  {data.proxied_count}
                </p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">
                  {ar ? "غير مربوطة" : "Unproxied"}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{data.unproxied_count}</p>
              </div>
            </div>

            {data.services.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {ar ? "لم يتم العثور على خدمات مستمعة." : "No listening services detected."}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{ar ? "الخدمة" : "Service"}</TableHead>
                      <TableHead>{ar ? "المنفذ" : "Port"}</TableHead>
                      <TableHead>{ar ? "الفئة" : "Category"}</TableHead>
                      <TableHead>{ar ? "حالة Nginx" : "Proxy status"}</TableHead>
                      <TableHead className="text-end">{ar ? "إجراء" : "Action"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.services.map((srv) => (
                      <TableRow key={srv.id}>
                        <TableCell>
                          <p className="font-medium text-sm">{srv.name}</p>
                          <p className="font-mono text-[11px] text-muted-foreground" dir="ltr">
                            {srv.bound_address}:{srv.port}
                            {srv.container_name ? ` · ${srv.container_name}` : ""}
                          </p>
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums" dir="ltr">
                          {srv.port}/{srv.protocol}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[11px]">
                            {srv.category.replace("_", " ")}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {srv.is_proxied ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="size-3.5" />
                              {srv.proxy_domain || (ar ? "مربوط" : "Proxied")}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {ar ? "غير مربوط" : "Unproxied"}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-end">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1.5 text-xs"
                            onClick={() => openGenerator(srv)}
                          >
                            <FileCode2 className="size-3.5" />
                            {ar ? "إنشاء إعداد" : "Generate config"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </>
        )}
      </CardContent>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-h-[88vh] w-[min(96vw,700px)] sm:max-w-2xl" dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle>
              {ar ? "إنشاء إعداد Nginx Reverse Proxy" : "Generate Nginx reverse-proxy snippet"}
            </DialogTitle>
            <DialogDescription className="font-mono text-xs" dir="ltr">
              {selected ? `${selected.name} · port ${selected.port}` : ""}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void submitGenerate(e)} className="space-y-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="proxy-domain">
                  {ar ? "اسم النطاق (Domain)" : "Domain name"}
                </FieldLabel>
                <Input
                  id="proxy-domain"
                  dir="ltr"
                  required
                  placeholder="app.example.com"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                />
                <FieldDescription>
                  {ar
                    ? "يتم التحقق الصارم من النطاق لمنع حقن أوامر Nginx."
                    : "Strictly validated to prevent Nginx directive injection."}
                </FieldDescription>
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="proxy-upstream">
                    {ar ? "عنوان الخدمة (Upstream)" : "Upstream host"}
                  </FieldLabel>
                  <Input
                    id="proxy-upstream"
                    dir="ltr"
                    required
                    value={upstreamHost}
                    onChange={(e) => setUpstreamHost(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="proxy-body">
                    {ar ? "الحد الأقصى للطلب" : "client_max_body_size"}
                  </FieldLabel>
                  <Input
                    id="proxy-body"
                    dir="ltr"
                    required
                    placeholder="50M"
                    value={maxBodySize}
                    onChange={(e) => setMaxBodySize(e.target.value)}
                  />
                </Field>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  checked={websocket}
                  onCheckedChange={(state) => setWebsocket(Boolean(state))}
                />
                <span>{ar ? "تفعيل ترويسات WebSocket (Upgrade)" : "Include WebSocket Upgrade headers"}</span>
              </label>
            </FieldGroup>

            <div className="flex items-center justify-end gap-2">
              <Button type="submit" disabled={generating || !domain.trim()}>
                {generating ? <LoaderCircle className="size-4 animate-spin" /> : <FileCode2 className="size-4" />}
                {ar ? "توليد الإعداد" : "Generate snippet"}
              </Button>
            </div>
          </form>

          {snippet && (
            <div className="space-y-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-muted-foreground" dir="ltr">
                  /etc/nginx/sites-available/{snippet.suggestedFileName}
                </span>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => void copyConfig()} className="gap-1.5">
                    <Copy className="size-3.5" />
                    {ar ? "نسخ" : "Copy"}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setConfirmDeploy(true)}
                    disabled={deploying}
                    className="gap-1.5"
                  >
                    <Rocket className="size-3.5" />
                    {ar ? "نشر واختبار وإعادة تحميل" : "Deploy, test & reload"}
                  </Button>
                </div>
              </div>
              <pre
                className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-5"
                dir="ltr"
              >
                {snippet.config}
              </pre>
            </div>
          )}

          {deployResult && (
            <div
              className={`space-y-2 rounded-lg border p-3 text-xs ${
                deployResult.ok
                  ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-300"
                  : "border-destructive/30 bg-destructive/5 text-destructive"
              }`}
            >
              <div className="flex items-center gap-2 font-medium">
                {deployResult.ok ? (
                  <CheckCircle2 className="size-4" />
                ) : (
                  <AlertTriangle className="size-4" />
                )}
                <span>
                  {deployResult.ok
                    ? ar
                      ? `تم النشر وإعادة التحميل: ${deployResult.file_path}`
                      : `Deployed & reloaded: ${deployResult.file_path}`
                    : deployResult.rolled_back
                      ? ar
                        ? "فشل فحص nginx -t — تم التراجع عن التغييرات تلقائياً."
                        : "nginx -t failed — previous config was restored automatically."
                      : ar
                        ? `حالة النشر: ${deployResult.status}`
                        : `Deploy status: ${deployResult.status}`}
                </span>
              </div>
              {deployResult.output && (
                <pre className="max-h-40 overflow-auto rounded bg-background/70 p-2 font-mono text-[11px] leading-4 text-foreground" dir="ltr">
                  {deployResult.output}
                </pre>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setSelected(null)}>
              {ar ? "إغلاق" : "Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog
        open={confirmDeploy}
        onOpenChange={(open) => {
          if (!open && !deploying) setConfirmDeploy(false);
        }}
        title={ar ? "تأكيد نشر إعداد Nginx" : "Confirm Nginx deploy & reload"}
        description={
          ar
            ? `سيُكتب الملف /etc/nginx/sites-available/${snippet?.suggestedFileName ?? ""} ويُفعَّل ثم يُنفَّذ nginx -t. إذا فشل الفحص فسيتم التراجع تلقائياً دون إعادة تحميل.`
            : `Writes /etc/nginx/sites-available/${snippet?.suggestedFileName ?? ""}, enables the symlink, and runs nginx -t. On failure, previous files are restored automatically without reloading.`
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "نشر الآن" : "Deploy now"}
        busy={deploying}
        onConfirm={() => void executeDeploy()}
      />
    </Card>
  );
}
