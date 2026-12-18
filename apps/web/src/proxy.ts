import { NextResponse, type NextRequest } from "next/server";
import { getLoginRedirectPath, hasSessionCookie } from "@/lib/auth-proxy";

/** Optimistic page gate + well-known metadata rewrite; the API validates every session. */
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/.well-known/")) {
    const subPath = request.nextUrl.pathname.slice("/.well-known".length);
    return NextResponse.rewrite(
      new URL(`/api/well-known${subPath}${request.nextUrl.search}`, request.url),
    );
  }

  const session = request.cookies.get("momken_session")?.value;
  if (!hasSessionCookie(session)) {
    return NextResponse.redirect(
      new URL(
        getLoginRedirectPath(request.nextUrl.pathname, request.nextUrl.search),
        request.url,
      ),
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/connect",
    "/devices",
    "/agents",
    "/operations/:path*",
    "/security/:path*",
    "/settings",
    "/.well-known/:path*",
  ],
};
