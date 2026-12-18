import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "dev.terminal.momken.com",
    "127.0.0.1",
    "localhost",
    "*.run.app",
  ],
  output: "standalone",
  devIndicators: false,
  experimental: {
    reactDebugChannel: false,
  },
  serverExternalPackages: [
    "@momken/api",
    "better-sqlite3",
    "ssh2",
    "nodemailer",
    "@nestjs/core",
    "@nestjs/common",
    "@nestjs/platform-express",
    "reflect-metadata",
  ],
  env: {
    NEXT_PUBLIC_DEMO_LOGIN_ENABLED:
      process.env.NEXT_PUBLIC_DEMO_LOGIN_ENABLED ?? "true",
  },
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
