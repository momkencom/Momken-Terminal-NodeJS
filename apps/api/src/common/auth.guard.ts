import type { CookieOptions, Request, Response } from "express";
import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  createParamDecorator,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { and, eq, gt } from "drizzle-orm";
import { getDatabase } from "../db";
import { users, webSessions } from "../db/schema";
import { sha256Hex } from "./crypto";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: string;
  sessionHash: string;
}

export type AuthedRequest = Request & { user?: AuthenticatedUser };

export const SESSION_COOKIE_NAME = "momken_session";

export function parseCookieHeader(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export function requestOrigin(req: Request): string {
  const forwardedProto = (req.headers["x-forwarded-proto"] as string | undefined)
    ?.split(",")[0]
    ?.trim();
  const proto = forwardedProto || req.protocol || "http";
  const forwardedHost = (req.headers["x-forwarded-host"] as string | undefined)
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || req.headers.host || "localhost:3000";
  return `${proto}://${host}`;
}

export function isSecureContext(req: Request): boolean {
  const forwardedProto = (req.headers["x-forwarded-proto"] as string | undefined)
    ?.split(",")[0]
    ?.trim()
    ?.toLowerCase();
  if (forwardedProto === "https") return true;
  if (req.protocol === "https" || req.secure) return true;
  const origin = req.headers.origin;
  if (origin && origin.startsWith("https://")) return true;
  const referer = req.headers.referer;
  if (referer && referer.startsWith("https://")) return true;
  return false;
}

export function isTrustedOrigin(originOrReferer: string, req: Request): boolean {
  try {
    const parsed = new URL(originOrReferer);
    const parsedHost = parsed.host.toLowerCase();

    // 1. Check against requestOrigin (x-forwarded-host or host)
    let reqOrigHost = "";
    try {
      reqOrigHost = new URL(requestOrigin(req)).host.toLowerCase();
    } catch {}
    if (reqOrigHost && parsedHost === reqOrigHost) return true;

    // 2. Check against host header
    const hostHeader = String(req.headers.host || "").toLowerCase();
    if (hostHeader && parsedHost === hostHeader) return true;

    // 3. Check against x-forwarded-host
    const xForwardedHost = (req.headers["x-forwarded-host"] as string | undefined)
      ?.split(",")[0]
      ?.trim()
      ?.toLowerCase();
    if (xForwardedHost && parsedHost === xForwardedHost) return true;

    // 4. Localhost / loopback check
    const isLoopbackCandidate =
      parsedHost.startsWith("localhost") ||
      parsedHost.startsWith("127.0.0.1") ||
      parsedHost.startsWith("[::1]");
    const isServerLoopback =
      !reqOrigHost ||
      reqOrigHost.startsWith("localhost") ||
      reqOrigHost.startsWith("127.0.0.1") ||
      reqOrigHost.startsWith("[::1]");
    if (isLoopbackCandidate && isServerLoopback) {
      return true;
    }

    // 5. Cloud Run / Google preview environments (*.run.app / *.google.com)
    if (parsedHost.endsWith(".run.app") || parsedHost.endsWith(".google.com")) {
      return true;
    }

    // 6. If origin and referer hosts match each other
    const referer = req.headers.referer;
    if (referer) {
      try {
        const refParsed = new URL(referer);
        if (refParsed.host.toLowerCase() === parsedHost) {
          return true;
        }
      } catch {}
    }

    return false;
  } catch {
    return false;
  }
}

export function assertSameOriginRequest(req: Request): void {
  const originHeader = req.headers.origin;
  if (originHeader) {
    if (!isTrustedOrigin(originHeader, req)) {
      throw new ForbiddenException("Cross-origin request rejected");
    }
    return;
  }

  const referer = req.headers.referer;
  if (referer) {
    if (!isTrustedOrigin(referer, req)) {
      throw new ForbiddenException("Cross-origin referer rejected");
    }
  }
}

export function setSessionCookie(res: Response, req: Request, token: string): void {
  const isHttps = isSecureContext(req);
  const cookieOptions: CookieOptions & { partitioned?: boolean } = {
    httpOnly: true,
    sameSite: isHttps ? "none" : "lax",
    secure: isHttps,
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    ...(isHttps ? { partitioned: true } : {}),
  };
  res.cookie(SESSION_COOKIE_NAME, token, cookieOptions);
}

export function clearSessionCookie(res: Response, req: Request): void {
  const isHttps = isSecureContext(req);
  const cookieOptions: CookieOptions & { partitioned?: boolean } = {
    httpOnly: true,
    sameSite: isHttps ? "none" : "lax",
    secure: isHttps,
    path: "/",
    ...(isHttps ? { partitioned: true } : {}),
  };
  res.clearCookie(SESSION_COOKIE_NAME, cookieOptions);
}

export function resolveSessionUser(req: Request): AuthenticatedUser | null {
  const rawToken = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
  if (!rawToken) return null;
  const idHash = sha256Hex(rawToken);
  const { db } = getDatabase();
  const now = new Date().toISOString();
  const row = db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
      sessionHash: webSessions.idHash,
    })
    .from(webSessions)
    .innerJoin(users, eq(users.id, webSessions.userId))
    .where(and(eq(webSessions.idHash, idHash), gt(webSessions.expiresAt, now)))
    .get();

  if (!row || !row.isActive) return null;
  db.update(webSessions)
    .set({ lastSeenAt: now })
    .where(eq(webSessions.idHash, idHash))
    .run();

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    sessionHash: row.sessionHash,
  };
}

@Injectable()
export class SessionAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const user = resolveSessionUser(req);
    if (!user) {
      throw new UnauthorizedException("Authentication required");
    }
    req.user = user;
    return true;
  }
}

export function isAdminRole(role: string | undefined | null): boolean {
  const normalized = String(role ?? "").trim().toLowerCase();
  return normalized === "admin" || normalized === "super_admin";
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const user = req.user ?? resolveSessionUser(req);
    if (!user) {
      throw new UnauthorizedException("Authentication required");
    }
    if (!isAdminRole(user.role)) {
      throw new ForbiddenException("Administrator role required");
    }
    req.user = user;
    return true;
  }
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.user) {
      throw new UnauthorizedException("Authentication required");
    }
    return req.user;
  },
);

