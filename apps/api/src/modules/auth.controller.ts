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
  NotFoundException,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { users, webSessions } from "../db/schema";
import { DEMO_ACCOUNTS, seedDemoAccounts } from "../db/seeds";
import {
  assertSameOriginRequest,
  clearSessionCookie,
  CurrentUser,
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
  const mode = (process.env.REGISTRATION_MODE?.trim() || "open").toLowerCase();
  const normalizedMode =
    mode === "closed" || mode === "invite" || mode === "open" ? mode : "open";
  return {
    mode: normalizedMode,
    enabled: normalizedMode !== "closed",
    invite_required: normalizedMode === "invite",
  };
}

@Controller()
export class AuthController {
  private createWebSession(userId: string, req: Request): string {
    const rawToken = randomToken("ms_", 32);
    const idHash = sha256Hex(rawToken);
    const now = new Date();
    const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const { db } = getDatabase();
    db.insert(webSessions)
      .values({
        idHash,
        userId,
        createdAt: now.toISOString(),
        expiresAt: expires.toISOString(),
        lastSeenAt: now.toISOString(),
        userAgent: String(req.headers["user-agent"] ?? "").slice(0, 256),
        ipAddress: String(req.ip ?? "").slice(0, 64),
      })
      .run();
    return rawToken;
  }

  @Get("api/v1/auth/registration")
  getRegistration() {
    return registrationConfig();
  }

  @Post("api/v1/auth/register")
  async register(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOriginRequest(req);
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

    const { db } = getDatabase();
    const existing = db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .get();
    if (existing) {
      throw new ConflictException("An account with this email already exists");
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    db.insert(users)
      .values({
        id: userId,
        email,
        name: displayName,
        passwordHash: hashPassword(password),
        isActive: true,
        role: "user",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const token = this.createWebSession(userId, req);
    setSessionCookie(res, req, token);
    recordAuditEvent({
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

    const { db } = getDatabase();
    const user = db.select().from(users).where(eq(users.email, email)).get();
    if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedException("Invalid email or password");
    }

    const token = this.createWebSession(user.id, req);
    setSessionCookie(res, req, token);
    recordAuditEvent({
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

  @Get("api/v1/auth/demo-accounts")
  getDemoAccounts() {
    const enabled = process.env.DEMO_LOGIN_ENABLED !== "false";
    return {
      enabled,
      accounts: enabled ? DEMO_ACCOUNTS : [],
    };
  }

  @Post("api/demo-login")
  @HttpCode(200)
  async demoLogin(
    @Body() body: Record<string, unknown> | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOriginRequest(req);
    if (process.env.DEMO_LOGIN_ENABLED === "false") {
      throw new NotFoundException("Demo login is disabled");
    }

    const requestedIdentifier = String(
      body?.email ??
      body?.account ??
      req.query?.account ??
      req.query?.email ??
      "",
    ).trim().toLowerCase();

    // Find requested account or default to admin
    let targetAccount = DEMO_ACCOUNTS.find(
      (a) =>
        a.id.toLowerCase() === requestedIdentifier ||
        a.email.toLowerCase() === requestedIdentifier,
    );

    if (!targetAccount) {
      if (requestedIdentifier === "admin@momken.com") {
        targetAccount = DEMO_ACCOUNTS[0];
      } else {
        const configuredDefaultEmail = process.env.DEMO_LOGIN_EMAIL?.trim().toLowerCase();
        if (configuredDefaultEmail) {
          targetAccount =
            DEMO_ACCOUNTS.find((a) => a.email.toLowerCase() === configuredDefaultEmail) ||
            DEMO_ACCOUNTS[0];
        } else {
          targetAccount = DEMO_ACCOUNTS[0];
        }
      }
    }

    const demoEmail = targetAccount.email;
    const { db, sqlite } = getDatabase();
    let user = db.select().from(users).where(eq(users.email, demoEmail)).get();

    if (!user) {
      seedDemoAccounts(db, sqlite);
      user = db.select().from(users).where(eq(users.email, demoEmail)).get();
    }

    if (!user) {
      throw new NotFoundException(`Demo user ${demoEmail} could not be initialized`);
    }

    const token = this.createWebSession(user.id, req);
    setSessionCookie(res, req, token);
    recordAuditEvent({
      userId: user.id,
      action: "auth.demo_login",
      resourceType: "user",
      resourceId: user.id,
      metadata: { demo_account: targetAccount.id, role: user.role },
    });

    return {
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      authenticated: true,
    };
  }

  @Post("api/v1/auth/logout")
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameOriginRequest(req);
    const rawToken = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
    if (rawToken) {
      const { db } = getDatabase();
      db.delete(webSessions).where(eq(webSessions.idHash, sha256Hex(rawToken))).run();
    }
    clearSessionCookie(res, req);
    return { ok: true };
  }

  @Get("api/v1/auth/me")
  @UseGuards(SessionAuthGuard)
  me(@CurrentUser() user: AuthenticatedUser) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      authenticated: true,
      preferences: readUserPreferences(user.id),
    };
  }
}
