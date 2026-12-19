"use client";

import {
  Activity,
  CircleCheck,
  Cloud,
  HardDrive,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
  Trash2,
  Eye,
  Folder,
  Pencil,
  Tag,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useState } from "react";
import { getDeviceConnectionLabel, getDeviceConnectionStatus } from "@/lib/device-connections";
import { WorkspaceStatCard } from "@/components/workspace-components";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type DeviceFolder = {
  id: string;
  name: string;
};

export type Device = {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  auth_type: string;
  created_at: string;
  connection_type?: "ssh" | "agent" | "hybrid";
  agent_online?: boolean;
  folder_id?: string | null;
  tags?: string[];
};
type Props = {
  devices: Device[];
  filteredDevices: Device[];
  folders?: DeviceFolder[];
  loading: boolean;
  online: boolean;
  locale: "ar" | "en";
  query: string;
  onQueryChange: (value: string) => void;
  onRefresh: () => void;
  onOpenOverview: (id: string) => void;
  onDeleteDevice: (id: string) => Promise<void>;
  onRenameDevice: (id: string, name: string) => Promise<void>;
  onOrganizeDevice?: (id: string, input: { folder_id: string | null; tags: string[] }) => Promise<void>;
  onAddAgent: () => void;
};

export function DeviceOverview(props: Props) {
  const [deleteTarget, setDeleteTarget] = useState<Device | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Device | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [organizeTarget, setOrganizeTarget] = useState<Device | null>(null);
  const [organizeFolderId, setOrganizeFolderId] = useState<string>("none");
  const [organizeTagsText, setOrganizeTagsText] = useState("");
  const [organizing, setOrganizing] = useState(false);
  const ar = props.locale === "ar";
  const folderMap = new Map((props.folders ?? []).map((folder) => [folder.id, folder.name]));
  const agentDevices = props.devices.filter(
    (device) => device.connection_type === "agent" || device.connection_type === "hybrid",
  );
  const onlineAgents = agentDevices.filter((device) => device.agent_online);
  const stats = [
    {
      label: ar ? "إجمالي الأجهزة" : "Total devices",
      value: props.devices.length,
      detail: ar
        ? "الأجهزة المحفوظة في مساحة العمل"
        : "Saved in this workspace",
      icon: Server,
    },
    {
      label: ar ? "اتصال Agent النشط" : "Online Agents",
      value: onlineAgents.length,
      detail: ar
        ? agentDevices.length + " أجهزة مرتبطة عبر Agent"
        : agentDevices.length + " devices enrolled with Agent",
      icon: Cloud,
    },
    {
      label: ar ? "أجهزة Agent غير متصلة" : "Offline Agents",
      value: Math.max(agentDevices.length - onlineAgents.length, 0),
      detail: ar ? "بانتظار اتصال Agent الصادر" : "Waiting for outbound Agent heartbeat",
      icon: WifiOff,
    },
    {
      label: ar ? "حالة المنصة" : "Platform status",
      value: props.online
        ? ar
          ? "متصل"
          : "Online"
        : ar
          ? "غير متاح"
          : "Offline",
      detail: ar ? "اتصال واجهة API" : "API connectivity",
      icon: Activity,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {!props.online && (
        <Alert variant="destructive">
          <WifiOff />
          <AlertTitle>
            {ar ? "واجهة API غير متاحة" : "API is unavailable"}
          </AlertTitle>
          <AlertDescription>
            {ar
              ? "تعذر تحديث قائمة الأجهزة. تحقق من اتصال الخادم ثم أعد المحاولة."
              : "The device inventory could not be refreshed. Check the server connection and try again."}
          </AlertDescription>
        </Alert>
      )}
      <section
        aria-label={ar ? "ملخص الأجهزة" : "Device summary"}
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        {stats.map((stat) => (
          <WorkspaceStatCard
            key={stat.label}
            label={stat.label}
            value={stat.value}
            detail={stat.detail}
            icon={stat.icon}
            loading={props.loading}
          />
        ))}
      </section>

      <Card className="gap-0 rounded-lg border-border py-0 shadow-none">
        <CardHeader className="gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <CardTitle className="text-base font-semibold">
              {ar ? "الأجهزة" : "Devices"}
            </CardTitle>
            <CardDescription className="text-xs">
              {ar
                ? "إدارة الأجهزة المرتبطة بحسابك عبر Connector Agent."
                : "Manage devices enrolled to your account through Connector Agent."}
            </CardDescription>
          </div>
          <CardAction className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <InputGroup className="h-9 w-full sm:w-56">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                value={props.query}
                onChange={(event) => props.onQueryChange(event.target.value)}
                placeholder={ar ? "ابحث عن جهاز…" : "Search devices…"}
              />
            </InputGroup>
            <Button
              size="sm"
              variant="outline"
              className="h-9 whitespace-nowrap"
              onClick={props.onRefresh}
              disabled={props.loading}
            >
              <RefreshCw
                data-icon="inline-start"
                className={props.loading ? "animate-spin" : ""}
              />
              {ar ? "تحديث" : "Refresh"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-9 whitespace-nowrap"
              onClick={props.onAddAgent}
            >
              <Cloud data-icon="inline-start" />
              {ar ? "ربط Agent" : "Connect Agent"}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="p-0">
          {props.loading ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : props.filteredDevices.length === 0 ? (
            <Empty className="m-4 min-h-64 border border-dashed">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HardDrive />
                </EmptyMedia>
                <EmptyTitle>
                  {props.devices.length
                    ? ar
                      ? "لا توجد نتائج"
                      : "No matching devices"
                    : ar
                      ? "ابدأ بإضافة جهازك الأول"
                      : "Add your first device"}
                </EmptyTitle>
                <EmptyDescription>
                  {props.devices.length
                    ? ar
                      ? "جرّب تغيير كلمات البحث."
                      : "Try changing your search terms."
                    : ar
                      ? "اربط جهازك الأول باستخدام Connector Agent دون الحاجة إلى إعداد SSH."
                      : "Enroll your first device with Connector Agent—no SSH setup required."}
                </EmptyDescription>
              </EmptyHeader>
              {!props.devices.length && (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={props.onAddAgent}>
                    <Cloud data-icon="inline-start" />
                    {ar ? "إضافة جهاز عبر Agent" : "Add device with Agent"}
                  </Button>
                </div>
              )}
            </Empty>
          ) : (
            <>
              <div className="divide-y divide-border md:hidden">
                {props.filteredDevices.map((device) => {
                  const agent = device.connection_type === "agent";
                  const online = device.connection_type === "ssh" || Boolean(device.agent_online);
                  const connectionLabel = getDeviceConnectionLabel(device);
                  const connectionStatus = getDeviceConnectionStatus(device, props.locale);
                  return (
                    <div key={device.id} className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-muted/40">
                            {agent ? (
                              <Cloud className="size-4.5 text-primary" />
                            ) : (
                              <Server className="size-4.5 text-muted-foreground" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {device.name}
                            </p>
                            <p className="truncate font-mono text-xs tabular-nums text-muted-foreground" dir="ltr">
                              {device.hostname}:{device.port} · {device.username}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                            online
                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {online ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />}
                          {connectionStatus}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">{connectionLabel}</span>
                        {device.folder_id && folderMap.get(device.folder_id) && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                            <Folder className="size-3" />
                            {folderMap.get(device.folder_id)}
                          </span>
                        )}
                        {(device.tags ?? []).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="default"
                          className="w-full"
                          onClick={() => props.onOpenOverview(device.id)}
                        >
                          <Eye className="size-3.5" data-icon="inline-start" />
                          {ar ? "نظرة عامة" : "Overview"}
                        </Button>
                        <div className="flex items-center justify-end gap-1">
                          {props.onOrganizeDevice && (
                            <Button
                              size="icon-sm"
                              variant="outline"
                              aria-label={ar ? "المجلد والوسوم" : "Folder & tags"}
                              onClick={() => {
                                setOrganizeTarget(device);
                                setOrganizeFolderId(device.folder_id || "none");
                                setOrganizeTagsText((device.tags ?? []).join(", "));
                              }}
                            >
                              <Tag className="size-4" />
                            </Button>
                          )}
                          <Button
                            size="icon-sm"
                            variant="outline"
                            aria-label={ar ? "تغيير اسم الجهاز" : "Rename device"}
                            onClick={() => {
                              setRenameTarget(device);
                              setRenameValue(device.name);
                            }}
                          >
                            <Pencil className="size-4" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="outline"
                            className="text-destructive hover:text-destructive"
                            aria-label={ar ? "حذف الجهاز" : "Delete device"}
                            onClick={() => setDeleteTarget(device)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="h-10 ps-5 text-xs font-medium text-muted-foreground">
                        {ar ? "الجهاز" : "Device"}
                      </TableHead>
                      <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                        {ar ? "نوع الاتصال" : "Connection"}
                      </TableHead>
                      <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                        {ar ? "الحالة" : "Status"}
                      </TableHead>
                      <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                        {ar ? "المستخدم" : "User"}
                      </TableHead>
                      <TableHead className="h-10 pe-5 text-end text-xs font-medium text-muted-foreground">
                        {ar ? "إجراء" : "Action"}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {props.filteredDevices.map((device) => {
                      const agent = device.connection_type === "agent";
                      const online = device.connection_type === "ssh" || Boolean(device.agent_online);
                      const connectionLabel = getDeviceConnectionLabel(device);
                      const connectionStatus = getDeviceConnectionStatus(device, props.locale);
                      return (
                        <TableRow key={device.id} className="h-12 hover:bg-muted/30">
                          <TableCell className="ps-5">
                            <div className="flex min-w-44 items-center gap-3">
                              <span className="grid size-8 shrink-0 place-items-center rounded-md border border-border bg-muted/40">
                                {agent ? <Cloud className="size-4 text-primary" /> : <Server className="size-4 text-muted-foreground" />}
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium text-foreground">
                                  {device.name}
                                </span>
                                <span className="block truncate font-mono text-xs tabular-nums text-muted-foreground">
                                  {device.hostname}:{device.port}
                                </span>
                                {(Boolean(device.folder_id && folderMap.get(device.folder_id)) ||
                                  (device.tags && device.tags.length > 0)) && (
                                  <span className="mt-1 flex flex-wrap items-center gap-1">
                                    {device.folder_id && folderMap.get(device.folder_id) && (
                                      <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                        <Folder className="size-2.5" />
                                        {folderMap.get(device.folder_id)}
                                      </span>
                                    )}
                                    {(device.tags ?? []).slice(0, 3).map((tag) => (
                                      <span
                                        key={tag}
                                        className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                                      >
                                        #{tag}
                                      </span>
                                    ))}
                                    {(device.tags ?? []).length > 3 && (
                                      <span className="text-[10px] text-muted-foreground">
                                        +{(device.tags ?? []).length - 3}
                                      </span>
                                    )}
                                  </span>
                                )}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">{connectionLabel}</span>
                            {device.connection_type === "hybrid" && (
                              <>
                                <span aria-hidden="true" className="mx-1.5">·</span>
                                <span>{ar ? "قناتان" : "Dual channel"}</span>
                              </>
                            )}
                          </TableCell>
                          <TableCell>
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                online
                                  ? "text-emerald-700 dark:text-emerald-400"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {online ? (
                                <Wifi className="size-3.5" />
                              ) : (
                                <WifiOff className="size-3.5" />
                              )}
                              {connectionStatus}
                            </span>
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {device.username}
                          </TableCell>
                          <TableCell className="pe-5 text-end">
                            <div className="flex items-center justify-end gap-1">
                              {props.onOrganizeDevice && (
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label={ar ? "المجلد والوسوم" : "Folder & tags"}
                                  title={ar ? "تنظيم المجلد والوسوم" : "Organize folder & tags"}
                                  onClick={() => {
                                    setOrganizeTarget(device);
                                    setOrganizeFolderId(device.folder_id || "none");
                                    setOrganizeTagsText((device.tags ?? []).join(", "));
                                  }}
                                >
                                  <Tag className="size-4" />
                                </Button>
                              )}
                              <Button size="icon-sm" variant="ghost" aria-label={ar ? "تغيير اسم الجهاز" : "Rename device"} title={ar ? "تغيير الاسم الظاهر فقط" : "Change display name only"} onClick={() => { setRenameTarget(device); setRenameValue(device.name); }}><Pencil className="size-4" /></Button>
                              <Button size="icon-sm" variant="ghost" aria-label={ar ? "نظرة عامة" : "Overview"} onClick={() => props.onOpenOverview(device.id)}><Eye className="size-4" /></Button>
                              <Button size="icon-sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={ar ? "حذف الجهاز" : "Delete device"} onClick={() => setDeleteTarget(device)}><Trash2 className="size-4" /></Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      <Dialog open={renameTarget !== null} onOpenChange={(open) => { if (!open && !renaming) setRenameTarget(null); }}>
        <DialogContent dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle>{ar ? "تغيير اسم الجهاز" : "Rename device"}</DialogTitle>
            <DialogDescription>{ar ? "غيّر الاسم المعروض في قائمة Devices فقط. لن تتغير هوية الجهاز أو عنوان الخادم أو إعدادات الاتصال." : "Change only the label shown in the Devices list. Device identity, server address and connection settings will remain unchanged."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="device-display-name" className="text-sm font-medium">{ar ? "اسم الجهاز" : "Device name"}</label>
            <Input id="device-display-name" value={renameValue} onChange={(event) => setRenameValue(event.target.value)} maxLength={100} autoFocus />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)} disabled={renaming}>{ar ? "إلغاء" : "Cancel"}</Button>
            <Button disabled={renaming || !renameValue.trim() || renameValue.trim() === renameTarget?.name} onClick={async () => { if (!renameTarget) return; setRenaming(true); try { await props.onRenameDevice(renameTarget.id, renameValue.trim()); setRenameTarget(null); } finally { setRenaming(false); } }}>{renaming ? (ar ? "جارٍ الحفظ…" : "Saving…") : (ar ? "حفظ الاسم" : "Save name")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={organizeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !organizing) setOrganizeTarget(null);
        }}
      >
        <DialogContent dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle>
              {ar ? "تنظيم الجهاز" : "Organize device"} · {organizeTarget?.name}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? "عيّن الجهاز إلى مجلد وأضف وسوماً مفصولة بفاصلة لتسهيل التصفية والتشغيل الجماعي."
                : "Assign this host to a folder and attach comma-separated tags for faster filtering and batch jobs."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="device-folder-select" className="text-sm font-medium">
                {ar ? "المجلد" : "Folder"}
              </label>
              <Select
                value={organizeFolderId}
                onValueChange={(value) => setOrganizeFolderId(value ?? "none")}
              >
                <SelectTrigger id="device-folder-select" className="w-full">
                  <SelectValue>
                    {organizeFolderId === "none"
                      ? ar
                        ? "بدون مجلد"
                        : "Unassigned"
                      : (props.folders ?? []).find((folder) => folder.id === organizeFolderId)
                          ?.name ?? (ar ? "بدون مجلد" : "Unassigned")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {ar ? "بدون مجلد" : "Unassigned"}
                  </SelectItem>
                  {(props.folders ?? []).map((folder) => (
                    <SelectItem key={folder.id} value={folder.id}>
                      {folder.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="device-tags-input" className="text-sm font-medium">
                {ar ? "الوسوم (مفصولة بفاصلة)" : "Tags (comma-separated)"}
              </label>
              <Input
                id="device-tags-input"
                value={organizeTagsText}
                onChange={(event) => setOrganizeTagsText(event.target.value)}
                placeholder="prod, eu-west, docker"
                dir="ltr"
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                {ar
                  ? "حتى 12 وسماً، يتم توحيدها وإزالة التكرار تلقائياً."
                  : "Up to 12 tags, normalized and deduplicated automatically."}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setOrganizeTarget(null)}
              disabled={organizing}
            >
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              disabled={organizing}
              onClick={async () => {
                if (!organizeTarget || !props.onOrganizeDevice) return;
                setOrganizing(true);
                try {
                  const tags = organizeTagsText
                    .split(",")
                    .map((item) => item.trim())
                    .filter(Boolean);
                  await props.onOrganizeDevice(organizeTarget.id, {
                    folder_id: organizeFolderId === "none" ? null : organizeFolderId,
                    tags,
                  });
                  setOrganizeTarget(null);
                } finally {
                  setOrganizing(false);
                }
              }}
            >
              {organizing ? (ar ? "جارٍ الحفظ…" : "Saving…") : (ar ? "حفظ" : "Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmActionDialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }} title={ar ? "حذف الجهاز؟" : "Delete device?"} description={ar ? "سيتم حذف بيانات الاتصال واعتماد Agent لهذا الجهاز. أغلق جلسات الطرفية النشطة أولاً." : "This removes the saved connection and Agent enrollment. Close active terminal sessions first."} cancelLabel={ar ? "إلغاء" : "Cancel"} confirmLabel={ar ? "حذف الجهاز" : "Delete device"} busy={deleting} onConfirm={async () => { if (!deleteTarget) return; setDeleting(true); try { await props.onDeleteDevice(deleteTarget.id); setDeleteTarget(null); } finally { setDeleting(false); } }} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Card className="shadow-none">
          <CardContent className="flex items-start gap-3 p-4">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
              <ShieldCheck className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {ar ? "حماية بيانات الاعتماد" : "Credential protection"}
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {ar
                  ? "يحصل كل جهاز على اعتماد مستقل وآمن بعد إتمام الربط."
                  : "Each device receives its own secure credential after enrollment."}
              </p>
            </div>
            <Badge variant="secondary" className="ms-auto shrink-0">
              <CircleCheck className="me-1 size-3" />
              {ar ? "مفعّل" : "Enabled"}
            </Badge>
          </CardContent>
        </Card>
        <Card className="shadow-none">
          <CardContent className="flex items-start gap-3 p-4">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
              <Activity className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {ar ? "اتصال الأجهزة" : "Device connectivity"}
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {ar
                  ? "يتصل Agent بالخدمة عبر HTTPS الصادر دون الحاجة لفتح منافذ واردة."
                  : "Agent connects over outbound HTTPS without opening inbound ports."}
              </p>
            </div>
            <Badge
              variant={props.online ? "secondary" : "outline"}
              className="ms-auto shrink-0"
            >
              {props.online
                ? ar
                  ? "متاح"
                  : "Available"
                : ar
                  ? "غير متاح"
                  : "Unavailable"}
            </Badge>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
