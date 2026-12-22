import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import {
  type CreateWebhookDto,
  type UpdateWebhookDto,
  WebhooksService,
} from "./webhooks.service";

@Controller("api/v1/webhooks")
@UseGuards(SessionAuthGuard)
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  async list(@CurrentUser() user: AuthenticatedUser) {
    return this.webhooks.listWebhooks(user.id);
  }

  @Post()
  async create(
    @Body() body: CreateWebhookDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const created = await this.webhooks.createWebhook(user.id, body);
    await recordAuditEvent({
      userId: user.id,
      action: "webhook.created",
      resourceType: "webhook",
      resourceId: created.id,
      metadata: { url: created.url, events: created.events },
    });
    return created;
  }

  @Get(":id")
  async getOne(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.webhooks.getWebhook(user.id, id);
  }

  @Put(":id")
  async update(
    @Param("id") id: string,
    @Body() body: UpdateWebhookDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const updated = await this.webhooks.updateWebhook(user.id, id, body);
    await recordAuditEvent({
      userId: user.id,
      action: "webhook.updated",
      resourceType: "webhook",
      resourceId: id,
      metadata: { url: updated.url, enabled: updated.enabled },
    });
    return updated;
  }

  @Delete(":id")
  @HttpCode(200)
  async delete(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const res = await this.webhooks.deleteWebhook(user.id, id);
    await recordAuditEvent({
      userId: user.id,
      action: "webhook.deleted",
      resourceType: "webhook",
      resourceId: id,
    });
    return res;
  }

  @Post(":id/test")
  @HttpCode(200)
  async sendTest(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const res = await this.webhooks.sendTestWebhook(user.id, id);
    await recordAuditEvent({
      userId: user.id,
      action: "webhook.tested",
      resourceType: "webhook",
      resourceId: id,
      metadata: { status: res.status, status_code: res.status_code },
    });
    return res;
  }

  @Get(":id/deliveries")
  async deliveries(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.webhooks.listDeliveries(user.id, id);
  }
}
