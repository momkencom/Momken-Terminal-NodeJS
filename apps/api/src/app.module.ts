import { Module } from "@nestjs/common";
import { AgentsController } from "./modules/agents.controller";
import { AgentsService } from "./modules/agents.service";
import { AuditController } from "./modules/audit.controller";
import { AuthController } from "./modules/auth.controller";
import { FilesController } from "./modules/files.controller";
import { HealthController } from "./modules/health.controller";
import { HostsController } from "./modules/hosts.controller";
import { LocalMcpController } from "./modules/local-mcp.controller";
import { McpController } from "./modules/mcp.controller";
import { McpGatewayController } from "./modules/mcp-gateway.controller";
import { McpGatewayService } from "./modules/mcp-gateway.service";
import { MonitoringController } from "./modules/monitoring.controller";
import { MonitoringService } from "./modules/monitoring.service";
import { OAuthController } from "./modules/oauth.controller";
import { PreferencesController } from "./modules/preferences.controller";
import { PrivilegedController } from "./modules/privileged.controller";
import { SchedulerService } from "./modules/scheduler.service";
import { SecretsController } from "./modules/secrets.controller";
import { SettingsController } from "./modules/settings.controller";
import { TerminalController } from "./modules/terminal.controller";
import { ProxyHubController } from "./modules/proxy-hub.controller";
import { ProxyHubService } from "./modules/proxy-hub.service";
import { WebhooksController } from "./modules/webhooks.controller";
import { WebhooksService } from "./modules/webhooks.service";

@Module({
  controllers: [
    HealthController,
    AuthController,
    SettingsController,
    PreferencesController,
    HostsController,
    SecretsController,
    AgentsController,
    TerminalController,
    FilesController,
    PrivilegedController,
    MonitoringController,
    OAuthController,
    LocalMcpController,
    McpController,
    McpGatewayController,
    WebhooksController,
    ProxyHubController,
    AuditController,
  ],
  providers: [
    AgentsService,
    MonitoringService,
    SchedulerService,
    WebhooksService,
    ProxyHubService,
    McpGatewayService,
  ],
})
export class AppModule {}
