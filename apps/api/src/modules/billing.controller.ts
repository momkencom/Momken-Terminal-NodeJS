import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  UseGuards,
} from "@nestjs/common";
import { eq } from "drizzle-orm";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { firstRow, getAsyncDb } from "../db";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import { QuotaService } from "./quota.service";

@Controller("api/v1/billing")
@UseGuards(SessionAuthGuard)
export class BillingController {
  constructor(private readonly quotaService: QuotaService) {}

  @Get("summary")
  async summary(@CurrentUser() user: AuthenticatedUser) {
    return this.quotaService.getBillingSummary(user.id);
  }

  @Get("plans")
  async plans() {
    return this.quotaService.listAvailablePlans();
  }

  @Get("connections")
  async connections(@CurrentUser() user: AuthenticatedUser) {
    return { connections: await this.quotaService.listConnectedAccounts(user.id) };
  }

  @Post("request-upgrade")
  @HttpCode(200)
  async requestUpgrade(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    const planId = String(body?.plan_id ?? "").trim();
    if (!planId) {
      throw new BadRequestException("plan_id is required");
    }
    const { db, tables } = getAsyncDb();
    const targetPlan = firstRow(
      await db
        .select()
        .from(tables.subscriptionPlans)
        .where(eq(tables.subscriptionPlans.id, planId))
        .limit(1),
    );
    if (!targetPlan || !targetPlan.isActive) {
      throw new NotFoundException("Requested subscription plan not found");
    }
    await recordAuditEvent({
      userId: user.id,
      actorType: "user",
      action: "billing.upgrade_requested",
      resourceType: "subscription_plan",
      resourceId: targetPlan.id,
      metadata: {
        plan_name: targetPlan.name,
        monthly_price_cents: targetPlan.monthlyPriceCents,
        note: String(body?.note ?? "").trim().slice(0, 240),
      },
    });
    return {
      status: "pending_review",
      plan_id: targetPlan.id,
      plan_name: targetPlan.name,
      message: `Upgrade request for ${targetPlan.name} recorded. An administrator will review and activate it.`,
    };
  }
}
