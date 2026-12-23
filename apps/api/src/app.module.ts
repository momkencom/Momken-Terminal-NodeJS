import { Module } from "@nestjs/common";
import { AgentsController } from "./modules/agents.controller";
import { AgentsService } from "./modules/agents.service";
import { AuditController } from "./modules/audit.controller";
import { AuthController } from "./modules/auth.controller";
import { HealthController } from "./modules/health.controller";
import { HostFilesController } from "./modules/host-files.controller";
import { HostsController } from "./modules/hosts.controller";
import { LocalMcpController } from "./modules/local-mcp.controller";
import { McpController } from "./modules/mcp.controller";
import { McpGatewayController } from "./modules/mcp-gateway.controller";
import { McpGatewayService } from "./modules/mcp-gateway.service";
import { MonitoringController } from "./modules/monitoring.controller";
import { MonitoringService } from "./modules/monitoring.service";
import { OAuthController } from "./modules/oauth.controller";
import { PreferencesController } from "./modules/preferences.controller";
import { SchedulerService } from "./modules/scheduler.service";
import { SecretsController } from "./modules/secrets.controller";
import { SettingsController } from "./modules/settings.controller";
import { WebhooksController } from "./modules/webhooks.controller";
import { WebhooksService } from "./modules/webhooks.service";
import { MarketplaceController } from "./modules/marketplace.controller";
import { MarketplaceService } from "./modules/marketplace.service";
import { AdminController } from "./modules/admin.controller";
import { AdminService } from "./modules/admin.service";
import { BillingController } from "./modules/billing.controller";
import { EventsController } from "./modules/events.controller";
import { LiveEventsService } from "./modules/live-events.service";
import { PrivilegedController } from "./modules/privileged.controller";
import { QuotaService } from "./modules/quota.service";

@Module({
  controllers: [
    HealthController,
    AuthController,
    SettingsController,
    PreferencesController,
    HostsController,
    HostFilesController,
    SecretsController,
    AgentsController,
    MonitoringController,
    OAuthController,
    LocalMcpController,
    McpController,
    McpGatewayController,
    WebhooksController,
    AuditController,
    MarketplaceController,
    AdminController,
    BillingController,
    PrivilegedController,
    EventsController,
  ],
  providers: [
    AgentsService,
    MonitoringService,
    SchedulerService,
    WebhooksService,
    McpGatewayService,
    MarketplaceService,
    AdminService,
    QuotaService,
    LiveEventsService,
  ],
})
export class AppModule {}
