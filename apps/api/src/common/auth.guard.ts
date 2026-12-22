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
import { firstRow, getAsyncDb } from "../db";
import { sha256Hex } from "./crypto";
import { getRedisClient } from "./redis-client";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: string;
  sessionHash: string;
}

export type AuthedRequest = Request & { user?: AuthenticatedUser };

export const SESSION_COOKIE_NAME = "momken_session";
const SESSION_CACHE_PREFIX = "momken:sess:";
const SESSION_CACHE_MAX_TTL_SEC = 60;
const LAST_SEEN_THROTTLE_MS = 60_000;

interface CachedSessionRecord {
  id: string;
  email: string;
  name: string;
  role: string;
  sessionHash: string;
  expiresAt: string;
  lastSeenAtMs: number;
}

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

    let reqOrigHost = "";
    try {
      reqOrigHost = new URL(requestOrigin(req)).host.toLowerCase();
    } catch {}
    if (reqOrigHost && parsedHost === reqOrigHost) return true;

    const hostHeader = String(req.headers.host || "").toLowerCase();
    if (hostHeader && parsedHost === hostHeader) return true;

    const xForwardedHost = (req.headers["x-forwarded-host"] as string | undefined)
      ?.split(",")[0]
      ?.trim()
      ?.toLowerCase();
    if (xForwardedHost && parsedHost === xForwardedHost) return true;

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

    if (parsedHost.endsWith(".run.app") || parsedHost.endsWith(".google.com")) {
      return true;
    }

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

export async function invalidateSessionCache(sessionHash: string): Promise<void> {
  if (!sessionHash) return;
  const redis = getRedisClient();
  if (!redis) return;
  await redis.del(`${SESSION_CACHE_PREFIX}${sessionHash}`);
}

export async function invalidateUserSessionsCache(userId: string): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    const { db, tables } = getAsyncDb();
    const sessions = await db
      .select({ idHash: tables.webSessions.idHash })
      .from(tables.webSessions)
      .where(eq(tables.webSessions.userId, userId));
    if (sessions.length > 0) {
      await redis.del(...sessions.map((s) => `${SESSION_CACHE_PREFIX}${s.idHash}`));
    }
  } catch {
    // Non-fatal cache invalidation failure.
  }
}

export async function resolveSessionUser(req: Request): Promise<AuthenticatedUser | null> {
  const rawToken = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
  if (!rawToken) return null;
  const idHash = sha256Hex(rawToken);
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const redis = getRedisClient();
  const cacheKey = `${SESSION_CACHE_PREFIX}${idHash}`;

  if (redis) {
    const cachedRaw = await redis.get(cacheKey);
    if (cachedRaw) {
      try {
        const cached = JSON.parse(cachedRaw) as CachedSessionRecord;
        const expiresAtMs = Date.parse(cached.expiresAt);
        if (cached.id && cached.sessionHash === idHash && Number.isFinite(expiresAtMs) && expiresAtMs > nowMs) {
          if (nowMs - (cached.lastSeenAtMs ?? 0) >= LAST_SEEN_THROTTLE_MS) {
            const { db, tables } = getAsyncDb();
            void db
              .update(tables.webSessions)
              .set({ lastSeenAt: now })
              .where(eq(tables.webSessions.idHash, idHash))
              .catch(() => {});
          }
          return {
            id: cached.id,
            email: cached.email,
            name: cached.name,
            role: cached.role,
            sessionHash: cached.sessionHash,
          };
        }
      } catch {
        // Fall through to authoritative database lookup on corrupt cache payload.
      }
    }
  }

  const { db, tables } = getAsyncDb();
  const row = firstRow(
    await db
      .select({
        id: tables.users.id,
        email: tables.users.email,
        name: tables.users.name,
        role: tables.users.role,
        isActive: tables.users.isActive,
        sessionHash: tables.webSessions.idHash,
        expiresAt: tables.webSessions.expiresAt,
      })
      .from(tables.webSessions)
      .innerJoin(tables.users, eq(tables.users.id, tables.webSessions.userId))
      .where(and(eq(tables.webSessions.idHash, idHash), gt(tables.webSessions.expiresAt, now)))
      .limit(1),
  );

  if (!row || !row.isActive) return null;

  await db
    .update(tables.webSessions)
    .set({ lastSeenAt: now })
    .where(eq(tables.webSessions.idHash, idHash));

  if (redis) {
    const remainingSec = Math.floor((Date.parse(row.expiresAt) - nowMs) / 1000);
    const ttlSec = Math.min(SESSION_CACHE_MAX_TTL_SEC, Math.max(1, remainingSec));
    if (remainingSec > 0) {
      const payload: CachedSessionRecord = {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        sessionHash: row.sessionHash,
        expiresAt: row.expiresAt,
        lastSeenAtMs: nowMs,
      };
      await redis.setEx(cacheKey, ttlSec, JSON.stringify(payload));
    }
  }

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
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const user = await resolveSessionUser(req);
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
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const user = req.user ?? (await resolveSessionUser(req));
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
