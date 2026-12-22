import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { readAppConfig, toPublicAppConfigPayload } from "../common/app-config";
import { pingActiveDatabase } from "../db";

@Controller()
export class HealthController {
  @Get("healthz")
  async healthz() {
    const db = await pingActiveDatabase();
    if (db.status !== "connected") {
      throw new ServiceUnavailableException({
        status: "error",
        engine: "nestjs",
        database: db.engine,
      });
    }
    return { status: "ok", engine: "nestjs", database: db.engine };
  }

  @Get("api/v1")
  async apiRoot() {
    const db = await pingActiveDatabase();
    if (db.status !== "connected") {
      throw new ServiceUnavailableException({
        status: "error",
        database: db.engine,
      });
    }
    const cfg = readAppConfig();
    return {
      status: "ok",
      service: `${cfg.slug}-api`,
      app_name: cfg.name,
      version: "0.3.0",
      database: db.engine,
    };
  }

  @Get("api/v1/public/config")
  publicConfig() {
    return toPublicAppConfigPayload(readAppConfig());
  }
}
