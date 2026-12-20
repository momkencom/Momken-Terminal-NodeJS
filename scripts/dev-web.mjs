import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(rootDir, "apps/web");
const nextBin = path.join(webDir, "node_modules/next/dist/bin/next");
const lockPath = path.join(webDir, ".next/dev/lock");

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
