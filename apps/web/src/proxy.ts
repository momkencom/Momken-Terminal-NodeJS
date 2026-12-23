import { NextResponse, type NextRequest } from "next/server";
import {
  getLoginRedirectPath,
  hasSessionCookie,
  isAuthEntryPath,
  resolveSetupRedirect,
} from "@/lib/auth-proxy";
import { dispatchToNestApi } from "@/lib/nest-bridge";

const PROTECTED_PREFIXES = [
  "/connect",
  "/devices",
  "/agents",
  "/operations",
  "/security",
  "/settings",
  "/admin",
];

function isProtectedPath(pathname: string): boolean {
  if (pathname === "/") return true;
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

async function fetchSetupRequired(request: NextRequest): Promise<boolean | null> {
  const apiBase = process.env.API_INTERNAL_URL?.trim();
  if (apiBase) {
    try {
      const res = await fetch(`${apiBase.replace(/\/+$/, "")}/api/v1/auth/setup/status`, {
        cache: "no-store",
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const data = (await res.json()) as { setup_required?: unknown };
        if (typeof data?.setup_required === "boolean") {
          return data.setup_required;
        }
      }
    } catch {
      // Upstream API unreachable (e.g. single-process mode); fall back to in-process Nest handler.
    }
  }
  try {
    const res = await dispatchToNestApi(
      new Request(new URL("/api/v1/auth/setup/status", request.url), {
        method: "GET",
        headers: { host: request.headers.get("host") ?? "127.0.0.1:3000" },
      }),
      "/api/v1/auth/setup/status",
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { setup_required?: unknown };
    return typeof data?.setup_required === "boolean" ? data.setup_required : null;
  } catch {
    return null;
  }
}

/** Optimistic page gate + setup redirect + well-known metadata rewrite; the API validates every session. */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (pathname === "/api/demo-login") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (pathname.startsWith("/.well-known/")) {
    const subPath = pathname.slice("/.well-known".length);
    return NextResponse.rewrite(
      new URL(`/api/well-known${subPath}${search}`, request.url),
    );
  }

  const session = request.cookies.get("momken_session")?.value;
  const hasSession = hasSessionCookie(session);

  const setupRequired = await fetchSetupRequired(request);
  if (setupRequired !== null) {
    const setupRedirect = resolveSetupRedirect({
      pathname,
      setupRequired,
      hasSession,
    });
    if (setupRedirect) {
      return NextResponse.redirect(new URL(setupRedirect, request.url));
    }
  }

  if (isAuthEntryPath(pathname)) {
    return NextResponse.next();
  }

  if (isProtectedPath(pathname) && !hasSession) {
    return NextResponse.redirect(
      new URL(getLoginRedirectPath(pathname, search), request.url),
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/login",
    "/register",
    "/setup",
    "/admin",
    "/admin/:path*",
    "/marketplace",
    "/marketplace/:path*",
    "/connect",
    "/connect/:path*",
    "/devices",
    "/devices/:path*",
    "/agents",
    "/agents/:path*",
    "/operations/:path*",
    "/security/:path*",
    "/settings",
    "/settings/:path*",
    "/api/demo-login",
    "/.well-known/:path*",
  ],
};
