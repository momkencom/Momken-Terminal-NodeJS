"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Cloud, Folder, FolderPlus, Pencil, Tag, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { DeviceOverview } from "@/components/device-overview";
import { useWorkspace } from "@/components/workspace-context";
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
import { useLocale } from "@/lib/preferences";
import {
  filterWorkspaceItems,
  workspaceRouteBySection,
} from "@/lib/workspace-navigation";

export default function DevicesPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const ar = locale === "ar";
  const {
    hosts,
    hostFolders,
    loadingHosts,
    apiOnline,
    refreshWorkspace,
    renameDevice,
    updateDeviceOrganization,
    deleteDevice,
    setPreferredDeviceHost,
  } = useWorkspace();

  const [query, setQuery] = useState("");
  const [selectedFolder, setSelectedFolder] = useState<string>("all");
  const [selectedTag, setSelectedTag] = useState<string>("all");
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState("");
  const [folderBusy, setFolderBusy] = useState(false);

  const folderNameById = useMemo(
    () => new Map(hostFolders.map((folder) => [folder.id, folder.name])),
    [hostFolders],
  );

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const host of hosts) {
      for (const tag of host.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [hosts]);

  const unassignedCount = useMemo(
    () => hosts.filter((host) => !host.folder_id).length,
    [hosts],
  );

  const filteredHosts = useMemo(() => {
    const matches = new Set(
      filterWorkspaceItems(
        hosts.map((host) => ({
          id: host.id,
          label: host.name,
          keywords: [
            host.hostname,
            host.username,
            host.connection_type ?? "ssh",
            ...(host.tags ?? []),
            host.folder_id ? (folderNameById.get(host.folder_id) ?? "") : "",
          ],
        })),
        query,
      ).map((item) => item.id),
    );
    return hosts.filter((host) => {
      if (!matches.has(host.id)) return false;
      if (selectedFolder === "unassigned" && host.folder_id) return false;
      if (
        selectedFolder !== "all" &&
        selectedFolder !== "unassigned" &&
        host.folder_id !== selectedFolder
      ) {
        return false;
      }
      if (selectedTag !== "all" && !(host.tags ?? []).includes(selectedTag)) {
        return false;
      }
      return true;
    });
  }, [hosts, query, selectedFolder, selectedTag, folderNameById]);

  async function createFolder() {
    const name = newFolderName.trim();
    if (!name || folderBusy) return;
    setFolderBusy(true);
    try {
      const response = await fetch("/api/v1/host-folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not create folder");
      setNewFolderName("");
      toast.success(ar ? "تم إنشاء المجلد" : "Folder created");
      refreshWorkspace();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create folder");
    } finally {
      setFolderBusy(false);
    }
  }

  async function saveFolderRename(id: string) {
    const name = editingFolderName.trim();
    if (!name || folderBusy) return;
    setFolderBusy(true);
    try {
      const response = await fetch(`/api/v1/host-folders/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not rename folder");
      setEditingFolderId(null);
      setEditingFolderName("");
      toast.success(ar ? "تم تعديل اسم المجلد" : "Folder renamed");
      refreshWorkspace();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not rename folder");
    } finally {
      setFolderBusy(false);
    }
  }

  async function deleteFolder(id: string) {
    if (folderBusy) return;
    setFolderBusy(true);
    try {
      const response = await fetch(`/api/v1/host-folders/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not delete folder");
      if (selectedFolder === id) setSelectedFolder("all");
      toast.success(ar ? "تم حذف المجلد" : "Folder deleted");
      refreshWorkspace();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete folder");
    } finally {
      setFolderBusy(false);
    }
  }

  const hasActiveFilter = selectedFolder !== "all" || selectedTag !== "all" || query.trim() !== "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => setFoldersOpen(true)}
          >
            <FolderPlus className="size-3.5" data-icon="inline-start" />
            {ar ? "إدارة المجلدات" : "Manage folders"}
          </Button>
          {hasActiveFilter && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="whitespace-nowrap text-muted-foreground"
              onClick={() => {
                setSelectedFolder("all");
                setSelectedTag("all");
                setQuery("");
              }}
            >
              <X className="size-3.5" data-icon="inline-start" />
              {ar ? "مسح التصفية" : "Clear filters"}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => router.push(workspaceRouteBySection.connect)}
          >
            <Cloud className="size-3.5" data-icon="inline-start" />
            {ar ? "إضافة جهاز عبر Agent" : "Add device with Agent"}
          </Button>
        </div>
      </div>

      {(hostFolders.length > 0 || allTags.length > 0) && (
        <div className="space-y-2.5 rounded-xl border border-border bg-card p-3 sm:p-4">
          {hostFolders.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="me-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <Folder className="size-3.5" />
                {ar ? "المجلدات:" : "Folders:"}
              </span>
              <button
                type="button"
                onClick={() => setSelectedFolder("all")}
                className={`min-h-9 sm:min-h-7 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  selectedFolder === "all"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? "الكل" : "All"} ({hosts.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedFolder("unassigned")}
                className={`min-h-9 sm:min-h-7 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  selectedFolder === "unassigned"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? "غير مصنف" : "Unassigned"} ({unassignedCount})
              </button>
              {hostFolders.map((folder) => {
                const count = hosts.filter((host) => host.folder_id === folder.id).length;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => setSelectedFolder(folder.id)}
                    className={`min-h-9 sm:min-h-7 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                      selectedFolder === folder.id
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {folder.name} ({count})
                  </button>
                );
              })}
            </div>
          )}

          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="me-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <Tag className="size-3.5" />
                {ar ? "الوسوم:" : "Tags:"}
              </span>
              <button
                type="button"
                onClick={() => setSelectedTag("all")}
                className={`min-h-9 sm:min-h-7 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  selectedTag === "all"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? "كل الوسوم" : "All tags"}
              </button>
              {allTags.map(([tag, count]) => (
                <button
                  key={tag}
                  type="button"
                  dir="ltr"
                  onClick={() => setSelectedTag(selectedTag === tag ? "all" : tag)}
                  className={`min-h-9 sm:min-h-7 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                    selectedTag === tag
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  #{tag} ({count})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <DeviceOverview
        devices={hosts}
        filteredDevices={filteredHosts}
        folders={hostFolders}
        loading={loadingHosts}
        online={apiOnline}
        query={query}
        locale={locale}
        onQueryChange={setQuery}
        onAddAgent={() => router.push(workspaceRouteBySection.connect)}
        onRenameDevice={renameDevice}
        onOrganizeDevice={updateDeviceOrganization}
        onDeleteDevice={deleteDevice}
        onRefresh={refreshWorkspace}
        onOpenOverview={(id) => {
          setPreferredDeviceHost(id);
          router.push(workspaceRouteBySection.device);
        }}
      />

      <Dialog open={foldersOpen} onOpenChange={setFoldersOpen}>
        <DialogContent dir={ar ? "rtl" : "ltr"} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "إدارة مجلدات الأجهزة" : "Manage device folders"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "أنشئ مجلدات لتجميع الخوادم حسب البيئة أو الفريق أو العميل. حذف المجلد لا يحذف الأجهزة."
                : "Group hosts by environment, team, or region. Deleting a folder unassigns hosts without removing them."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void createFolder();
              }}
              className="flex gap-2"
            >
              <Input
                value={newFolderName}
                onChange={(event) => setNewFolderName(event.target.value)}
                placeholder={ar ? "اسم المجلد الجديد (مثل Production)" : "New folder name (e.g. Production)"}
                maxLength={60}
              />
              <Button type="submit" disabled={folderBusy || !newFolderName.trim()}>
                {ar ? "إضافة" : "Add"}
              </Button>
            </form>

            <div className="max-h-60 space-y-2 overflow-y-auto">
              {hostFolders.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  {ar ? "لا توجد مجلدات بعد." : "No folders created yet."}
                </p>
              ) : (
                hostFolders.map((folder) => {
                  const count = hosts.filter((host) => host.folder_id === folder.id).length;
                  const editing = editingFolderId === folder.id;
                  return (
                    <div
                      key={folder.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                    >
                      {editing ? (
                        <div className="flex flex-1 items-center gap-2">
                          <Input
                            value={editingFolderName}
                            onChange={(event) => setEditingFolderName(event.target.value)}
                            maxLength={60}
                            className="h-8 text-xs"
                          />
                          <Button
                            size="sm"
                            disabled={folderBusy || !editingFolderName.trim()}
                            onClick={() => void saveFolderRename(folder.id)}
                          >
                            {ar ? "حفظ" : "Save"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setEditingFolderId(null);
                              setEditingFolderName("");
                            }}
                          >
                            {ar ? "إلغاء" : "Cancel"}
                          </Button>
                        </div>
                      ) : (
                        <>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{folder.name}</p>
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              {count} {ar ? "جهاز" : "device(s)"}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={ar ? "إعادة تسمية المجلد" : "Rename folder"}
                              onClick={() => {
                                setEditingFolderId(folder.id);
                                setEditingFolderName(folder.name);
                              }}
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              className="text-destructive hover:text-destructive"
                              disabled={folderBusy}
                              aria-label={ar ? "حذف المجلد" : "Delete folder"}
                              onClick={() => void deleteFolder(folder.id)}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFoldersOpen(false)}>
              {ar ? "إغلاق" : "Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

