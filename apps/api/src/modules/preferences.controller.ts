import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Put,
  UseGuards,
} from "@nestjs/common";
import { eq } from "drizzle-orm";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { firstRow, getAsyncDb } from "../db";
import { recordAuditEvent } from "../terminal-engine/host-loader";

export type UserLocale = "ar" | "en";
export type UserTheme = "light" | "dark" | "system";
export type UserDensity = "comfortable" | "compact";

export interface UserPreferencesPayload {
  locale: UserLocale;
  theme: UserTheme;
  density: UserDensity;
  updated_at: string;
}

const VALID_LOCALES = new Set<UserLocale>(["ar", "en"]);
const VALID_THEMES = new Set<UserTheme>(["light", "dark", "system"]);
const VALID_DENSITIES = new Set<UserDensity>(["comfortable", "compact"]);

export async function readUserPreferences(userId: string): Promise<UserPreferencesPayload> {
  const { db, tables } = getAsyncDb();
  const row = firstRow(
    await db
      .select()
      .from(tables.userPreferences)
      .where(eq(tables.userPreferences.userId, userId))
      .limit(1),
  );
  if (!row) {
    return {
      locale: "ar",
      theme: "system",
      density: "comfortable",
      updated_at: "",
    };
  }
  return {
    locale: VALID_LOCALES.has(row.locale as UserLocale) ? (row.locale as UserLocale) : "ar",
    theme: VALID_THEMES.has(row.theme as UserTheme) ? (row.theme as UserTheme) : "system",
    density: VALID_DENSITIES.has(row.density as UserDensity)
      ? (row.density as UserDensity)
      : "comfortable",
    updated_at: row.updatedAt,
  };
}

@Controller("api/v1/settings/preferences")
@UseGuards(SessionAuthGuard)
export class PreferencesController {
  @Get()
  async getPreferences(@CurrentUser() user: AuthenticatedUser): Promise<UserPreferencesPayload> {
    return readUserPreferences(user.id);
  }

  @Put()
  async updatePreferences(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UserPreferencesPayload> {
    const existing = await readUserPreferences(user.id);

    let nextLocale: UserLocale = existing.locale;
    if (body?.locale !== undefined) {
      const candidate = String(body.locale).trim().toLowerCase() as UserLocale;
      if (!VALID_LOCALES.has(candidate)) {
        throw new BadRequestException("locale must be 'ar' or 'en'");
      }
      nextLocale = candidate;
    }

    let nextTheme: UserTheme = existing.theme;
    if (body?.theme !== undefined) {
      const candidate = String(body.theme).trim().toLowerCase() as UserTheme;
      if (!VALID_THEMES.has(candidate)) {
        throw new BadRequestException("theme must be 'light', 'dark', or 'system'");
      }
      nextTheme = candidate;
    }

    let nextDensity: UserDensity = existing.density;
    if (body?.density !== undefined) {
      const candidate = String(body.density).trim().toLowerCase() as UserDensity;
      if (!VALID_DENSITIES.has(candidate)) {
        throw new BadRequestException("density must be 'comfortable' or 'compact'");
      }
      nextDensity = candidate;
    }

    const now = new Date().toISOString();
    const { db, tables } = getAsyncDb();
    await db
      .insert(tables.userPreferences)
      .values({
        userId: user.id,
        locale: nextLocale,
        theme: nextTheme,
        density: nextDensity,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: tables.userPreferences.userId,
        set: {
          locale: nextLocale,
          theme: nextTheme,
          density: nextDensity,
          updatedAt: now,
        },
      });

    await recordAuditEvent({
      userId: user.id,
      action: "settings.preferences.updated",
      resourceType: "settings",
      resourceId: "preferences",
      metadata: {
        locale: nextLocale,
        theme: nextTheme,
        density: nextDensity,
      },
    });

    return {
      locale: nextLocale,
      theme: nextTheme,
      density: nextDensity,
      updated_at: now,
    };
  }
}
