import crypto from "node:crypto";
import type { Request, Response } from "express";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import {
  firstRow,
  getAsyncDb,
  seedStarterMarketplaceCatalogAsync,
  type AsyncDb,
  type AppSchema,
} from "../db";
import {
  assertSameOriginRequest,
  clearSessionCookie,
  CurrentUser,
  invalidateSessionCache,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  SessionAuthGuard,
  setSessionCookie,
  type AuthenticatedUser,
} from "../common/auth.guard";
import {
  hashPassword,
  randomToken,
  safeEqualStrings,
  sha256Hex,
  verifyPassword,
} from "../common/crypto";
import {
  isValidEmail,
  normalizeEmail,
  validatePasswordStrength,
} from "../common/validation";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import { readUserPreferences } from "./preferences.controller";

function registrationConfig() {
  const raw = (process.env.REGISTRATION_MODE?.trim() || "closed").toLowerCase();
  const normalizedMode =
    raw === "open"
      ? "open"
      : raw === "invite" || raw === "invite_only"
        ? "invite"
        : "closed";
  return {
    mode: normalizedMode,
    enabled: normalizedMode !== "closed",
    invite_required: normalizedMode === "invite",
  };
}

async function hasConfiguredAdmin(db: AsyncDb, tables: AppSchema): Promise<boolean> {
  const row = firstRow(
    await db
      .select({ id: tables.users.id })
      .from(tables.users)
      .where(
        and(
          inArray(tables.users.role, ["admin", "super_admin"]),
          eq(tables.users.isActive, true),
        ),
      )
      .limit(1),
  );
  return Boolean(row);
}

@Controller()
export class AuthController {
  private async createWebSession(userId: string, req: Request): Promise<string> {
    const rawToken = randomToken("ms_", 32);
    const idHash = sha256Hex(rawToken);
    const now = new Date();
    const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const { db, tables } = getAsyncDb();
    await db.insert(tables.webSessions).values({
      idHash,
      userId,
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
      lastSeenAt: now.toISOString(),
      userAgent: String(req.headers["user-agent"] ?? "").slice(0, 256),
      ipAddress: String(req.ip ?? "").slice(0, 64),
    });
    return rawToken;
  }

  @Get("api/v1/auth/setup/status")
  async getSetupStatus(@Res({ passthrough: true }) res: Response) {
    res.setHeader("Cache-Control", "no-store");
    const { db, tables } = getAsyncDb();
    const adminExists = await hasConfiguredAdmin(db, tables);
    return {
      setup_required: !adminExists,
      admin_exists: adminExists,
    };
  }

  @Post("api/v1/auth/setup")
  async setupAdmin(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOriginRequest(req);
    const email = normalizeEmail(String(body?.email ?? ""));
    const password = String(body?.password ?? "");
    const confirmRaw = body?.confirm_password ?? body?.confirmPassword;
    const hasConfirm = confirmRaw !== undefined && confirmRaw !== null;
    const confirmPassword = hasConfirm ? String(confirmRaw) : password;
    const displayName =
      String(body?.display_name ?? body?.name ?? "").trim() ||
      email.split("@")[0] ||
      "Administrator";

    if (!isValidEmail(email)) {
      throw new BadRequestException("Valid email address is required");
    }
    const pwErr = validatePasswordStrength(password);
    if (pwErr) {
      throw new BadRequestException(pwErr);
    }
    if (hasConfirm && confirmPassword !== password) {
      throw new BadRequestException("Passwords do not match");
    }
    if (displayName.length > 80) {
      throw new BadRequestException("Display name must be at most 80 characters");
    }

    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(password);

    await db.transaction(async (tx) => {
      if (await hasConfiguredAdmin(tx, tables)) {
        throw new ConflictException(
          "Initial administrator setup has already been completed",
        );
      }
      const existing = firstRow(
        await tx
          .select({ id: tables.users.id })
          .from(tables.users)
          .where(eq(tables.users.email, email))
          .limit(1),
      );
      if (existing) {
        throw new ConflictException("An account with this email already exists");
      }
      await tx.insert(tables.users).values({
        id: userId,
        email,
        name: displayName,
        passwordHash,
        isActive: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
    });

    try {
      await seedStarterMarketplaceCatalogAsync(userId);
    } catch (err) {
      console.error("[auth.setup] marketplace catalog seed error:", err);
    }

    const token = await this.createWebSession(userId, req);
    setSessionCookie(res, req, token);
    await recordAuditEvent({
      userId,
      action: "auth.setup_admin",
      resourceType: "user",
      resourceId: userId,
    });

    return {
      user: { id: userId, email, name: displayName, role: "admin" },
      id: userId,
      email,
      name: displayName,
      role: "admin",
      authenticated: true,
    };
  }

  @Get("api/v1/auth/registration")
  async getRegistration(@Res({ passthrough: true }) res: Response) {
    res.setHeader("Cache-Control", "no-store");
    const { db, tables } = getAsyncDb();
    const adminExists = await hasConfiguredAdmin(db, tables);
    const config = registrationConfig();
    return {
      ...config,
      enabled: adminExists && config.enabled,
      setup_required: !adminExists,
    };
  }

  @Post("api/v1/auth/register")
  async register(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOriginRequest(req);
    const { db, tables } = getAsyncDb();
    if (!(await hasConfiguredAdmin(db, tables))) {
      throw new ForbiddenException(
        "Complete initial administrator setup at /setup first",
      );
    }
    const reg = registrationConfig();
    if (!reg.enabled) {
      throw new ForbiddenException("Registration is currently disabled");
    }

    const email = normalizeEmail(String(body?.email ?? ""));
    const password = String(body?.password ?? "");
    const displayName =
      String(body?.display_name ?? body?.name ?? "").trim() ||
      email.split("@")[0] ||
      "User";
    const inviteCode = String(body?.invite_code ?? "").trim();

    if (!isValidEmail(email)) {
      throw new BadRequestException("Valid email address is required");
    }
    const pwErr = validatePasswordStrength(password);
    if (pwErr) {
      throw new BadRequestException(pwErr);
    }
    if (displayName.length > 80) {
      throw new BadRequestException("Display name must be at most 80 characters");
    }
    if (reg.invite_required) {
      const expected = process.env.REGISTRATION_INVITE_CODE?.trim() ?? "";
      if (!expected || !safeEqualStrings(inviteCode, expected)) {
        throw new ForbiddenException("Valid registration invite code is required");
      }
    }

    const existing = firstRow(
      await db
        .select({ id: tables.users.id })
        .from(tables.users)
        .where(eq(tables.users.email, email))
        .limit(1),
    );
    if (existing) {
      throw new ConflictException("An account with this email already exists");
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    await db.insert(tables.users).values({
      id: userId,
      email,
      name: displayName,
      passwordHash: hashPassword(password),
      isActive: true,
      role: "user",
      createdAt: now,
      updatedAt: now,
    });

    const token = await this.createWebSession(userId, req);
    setSessionCookie(res, req, token);
    await recordAuditEvent({
      userId,
      action: "auth.register",
      resourceType: "user",
      resourceId: userId,
    });

    return {
      user: { id: userId, email, name: displayName },
      id: userId,
      email,
      name: displayName,
      authenticated: true,
    };
  }

  @Post("api/v1/auth/login")
  @HttpCode(200)
  async login(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOriginRequest(req);
    const email = normalizeEmail(String(body?.email ?? ""));
    const password = String(body?.password ?? "");
    if (!email || !password) {
      throw new BadRequestException("Email and password are required");
    }

    const { db, tables } = getAsyncDb();
    const user = firstRow(
      await db.select().from(tables.users).where(eq(tables.users.email, email)).limit(1),
    );
    if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedException("Invalid email or password");
    }

    const token = await this.createWebSession(user.id, req);
    setSessionCookie(res, req, token);
    await recordAuditEvent({
      userId: user.id,
      action: "auth.login",
      resourceType: "user",
      resourceId: user.id,
    });

    return {
      user: { id: user.id, email: user.email, name: user.name },
      id: user.id,
      email: user.email,
      name: user.name,
      authenticated: true,
    };
  }

  @Post("api/v1/auth/logout")
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameOriginRequest(req);
    const rawToken = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
    if (rawToken) {
      const idHash = sha256Hex(rawToken);
      const { db, tables } = getAsyncDb();
      await db.delete(tables.webSessions).where(eq(tables.webSessions.idHash, idHash));
      await invalidateSessionCache(idHash);
    }
    clearSessionCookie(res, req);
    return { ok: true };
  }

  @Get("api/v1/auth/me")
  @UseGuards(SessionAuthGuard)
  async me(@CurrentUser() user: AuthenticatedUser) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      authenticated: true,
      preferences: await readUserPreferences(user.id),
    };
  }
}
