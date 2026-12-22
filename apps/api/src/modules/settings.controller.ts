import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import nodemailer from "nodemailer";
import { readAppConfig } from "../common/app-config";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { isValidEmail, normalizeEmail } from "../common/validation";
import { recordAuditEvent } from "../terminal-engine/host-loader";

function smtpConfig() {
  const host = process.env.SMTP_HOST?.trim() ?? "";
  const port = Number.parseInt(process.env.SMTP_PORT?.trim() || "587", 10);
  const username = process.env.SMTP_USERNAME?.trim() ?? "";
  const password = process.env.SMTP_PASSWORD ?? "";
  const from = process.env.SMTP_FROM?.trim() ?? "";
  const configured = Boolean(host && from && Number.isInteger(port) && port > 0);
  return { host, port, username, password, from, configured };
}

@Controller("api/v1/settings/email")
@UseGuards(SessionAuthGuard)
export class SettingsController {
  @Get()
  getEmailSettings() {
    const cfg = smtpConfig();
    if (!cfg.configured) {
      return { configured: false };
    }
    return {
      configured: true,
      host: cfg.host,
      port: cfg.port,
      from: cfg.from,
      username: cfg.username || undefined,
    };
  }

  @Post("test")
  @HttpCode(200)
  async sendTestEmail(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const cfg = smtpConfig();
    if (!cfg.configured) {
      throw new ServiceUnavailableException("SMTP email delivery is not configured");
    }
    const to = normalizeEmail(String(body?.to ?? user.email));
    if (!isValidEmail(to)) {
      throw new BadRequestException("Valid recipient email is required");
    }

    const transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.port === 465,
      auth: cfg.username ? { user: cfg.username, pass: cfg.password } : undefined,
    });
    const appCfg = readAppConfig();
    await transporter.sendMail({
      from: cfg.from,
      to,
      subject: `${appCfg.name} SMTP test`,
      text: `SMTP delivery from ${appCfg.name} is configured and working.`,
    });

    recordAuditEvent({
      userId: user.id,
      action: "settings.email.tested",
      resourceType: "settings",
      resourceId: "email",
      metadata: { to },
    });
    return { ok: true, to };
  }
}
