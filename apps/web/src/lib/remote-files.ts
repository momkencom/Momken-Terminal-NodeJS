export function normalizeClientRemotePath(raw: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === ".") return ".";
  if (trimmed.includes("\0") || trimmed.includes("\\")) {
    throw new Error("Invalid remote path");
  }
  const isAbs = trimmed.startsWith("/");
  const parts = trimmed.split("/").filter(Boolean);
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) {
        if (isAbs) continue;
        throw new Error("Path traversal is not allowed");
      }
      resolved.pop();
      continue;
    }
    resolved.push(part);
  }
  if (isAbs) return "/" + resolved.join("/");
  return resolved.length > 0 ? resolved.join("/") : ".";
}

export function joinRemotePath(basePath: string, entryName: string): string {
  const cleanEntry = entryName.trim();
  if (!cleanEntry || cleanEntry === "." || cleanEntry === ".." || cleanEntry.includes("/") || cleanEntry.includes("\0")) {
    throw new Error("Invalid entry name");
  }
  const normalizedBase = normalizeClientRemotePath(basePath);
  if (normalizedBase === ".") return cleanEntry;
  if (normalizedBase === "/") return `/${cleanEntry}`;
  return `${normalizedBase}/${cleanEntry}`;
}

export function parentRemotePath(currentPath: string): string {
  const normalized = normalizeClientRemotePath(currentPath);
  if (normalized === "." || normalized === "/") return normalized;
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return ".";
  if (idx === 0) return "/";
  return normalized.slice(0, idx);
}

export function quotePosixPath(remotePath: string): string {
  const clean = normalizeClientRemotePath(remotePath);
  return `'${clean.replace(/'/g, `'\\''`)}'`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}
