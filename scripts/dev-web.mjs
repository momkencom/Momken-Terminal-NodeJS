import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(rootDir, "apps/web");
const mcpDistEntry = path.join(rootDir, "apps/mcp-server/dist/index.js");
const apiDistEntry = path.join(rootDir, "apps/api/dist/nest-handler.js");
const nextBin = path.join(webDir, "node_modules/next/dist/bin/next");
const lockPath = path.join(webDir, ".next/dev/lock");

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
if (!fs.existsSync(mcpDistEntry)) {
  execFileSync(npmCmd, ["run", "build", "--workspace=apps/mcp-server"], {
    cwd: rootDir,
    stdio: "inherit",
    env: process.env,
  });
}
if (!fs.existsSync(apiDistEntry)) {
  execFileSync(npmCmd, ["run", "build", "--workspace=apps/api"], {
    cwd: rootDir,
    stdio: "inherit",
    env: process.env,
  });
}

try {
  if (fs.existsSync(lockPath)) {
    fs.unlinkSync(lockPath);
  }
} catch {
  // Ignore stale lock cleanup errors; Next.js will handle active locks.
}

const child = spawn(
  process.execPath,
  [nextBin, "dev", "-p", "3000", "-H", "0.0.0.0"],
  {
    cwd: webDir,
    stdio: "inherit",
    env: process.env,
  },
);

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
