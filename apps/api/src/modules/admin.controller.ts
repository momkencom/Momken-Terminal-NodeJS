import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import {
  AdminGuard,
  CurrentUser,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { AdminService } from "./admin.service";

@Controller("api/v1/admin")
@UseGuards(SessionAuthGuard, AdminGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get("overview")
  overview() {
    return this.adminService.getOverview();
  }

  @Get("users")
  listUsers() {
    return this.adminService.listUsers();
  }

  @Post("users")
  createUser(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.createUser(user.id, body ?? {});
  }

  @Put("users/:id")
  updateUser(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.updateUser(user.id, id, body ?? {});
  }

  @Get("plans")
  listPlans() {
    return this.adminService.listPlans();
  }

  @Post("plans")
  createPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.createPlan(user.id, body ?? {});
  }

  @Put("plans/:id")
  updatePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.updatePlan(user.id, id, body ?? {});
  }

  @Delete("plans/:id")
  deletePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.adminService.deletePlan(user.id, id);
  }

  @Get("marketplace")
  listMarketplace() {
    return this.adminService.listMarketplaceApps();
  }

  @Post("marketplace")
  createMarketplaceApp(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.createMarketplaceApp(user.id, body ?? {});
  }

  @Put("marketplace/:id")
  updateMarketplaceApp(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.updateMarketplaceApp(user.id, id, body ?? {});
  }

  @Delete("marketplace/:id")
  deleteMarketplaceApp(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.adminService.deleteMarketplaceApp(user.id, id);
  }

  @Get("gateways")
  listGateways() {
    return this.adminService.listGateways();
  }

  @Get("audit")
  listAudit() {
    return this.adminService.listAuditEvents();
  }

  @Get("oauth-providers")
  listOAuthProviders() {
    return this.adminService.listOAuthProviders();
  }

  @Put("oauth-providers/:appId")
  upsertOAuthProvider(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.upsertOAuthProvider(user.id, appId, body ?? {});
  }

  @Post("oauth-providers/:appId/reset-secret")
  resetOAuthProviderSecret(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
  ) {
    return this.adminService.resetOAuthProviderSecret(user.id, appId);
  }

  @Get("oauth-connections")
  listOAuthConnections() {
    return this.adminService.listOAuthConnections();
  }

  @Delete("oauth-connections/:id")
  forceDisconnectOAuthConnection(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.adminService.forceDisconnectOAuthConnection(user.id, id);
  }
}
