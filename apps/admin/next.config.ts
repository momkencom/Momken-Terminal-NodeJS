import type { NextConfig } from "next";

const DEFAULT_ALLOWED_DEV_ORIGINS = [
  "dev.terminal.momken.com",
  "127.0.0.1",
  "localhost",
  "*.run.app",
  "**.run.app",
];

function extractHostname(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).hostname;
  } catch {
    return "";
  }
}

const extraDevOrigins = [
  extractHostname(process.env.APP_URL),
  extractHostname(process.env.ADMIN_APP_URL),
  ...(process.env.ALLOWED_DEV_ORIGINS ?? "").split(",").map((entry) => entry.trim()),
].filter(Boolean);

const nextConfig: NextConfig = {
  allowedDevOrigins: Array.from(new Set([...DEFAULT_ALLOWED_DEV_ORIGINS, ...extraDevOrigins])),
  devIndicators: false,
  experimental: {
    reactDebugChannel: false,
  },
  serverExternalPackages: [
    "@momken/api",
    "better-sqlite3",
    "pg",
    "ssh2",
    "nodemailer",
    "@nestjs/core",
    "@nestjs/common",
    "@nestjs/platform-express",
    "reflect-metadata",
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
