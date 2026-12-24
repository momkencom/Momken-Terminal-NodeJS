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
  extractHostname(process.env.MCP_PUBLIC_ORIGIN),
  ...(process.env.ALLOWED_DEV_ORIGINS ?? "").split(",").map((entry) => entry.trim()),
].filter(Boolean);

const nextConfig: NextConfig = {
  allowedDevOrigins: Array.from(new Set([...DEFAULT_ALLOWED_DEV_ORIGINS, ...extraDevOrigins])),
  output: "standalone",
  devIndicators: false,
  experimental: {
    reactDebugChannel: false,
  },
  outputFileTracingIncludes: {
    "/api/**": [
      "../mcp-server/dist/**/*",
      "../api/migrations/**/*",
    ],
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
  async rewrites() {
    return [
      { source: "/healthz", destination: `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:8081"}/healthz` },
      { source: "/agent/:path*", destination: `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:8081"}/agent/:path*` },
      { source: "/d/:path*", destination: `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:8081"}/d/:path*` },
      { source: "/mcp", destination: `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:8081"}/mcp` },
      { source: "/oauth/:path*", destination: `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:8081"}/oauth/:path*` },
      { source: "/.well-known/:path*", destination: `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:8081"}/.well-known/:path*` },
    ];
  },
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
