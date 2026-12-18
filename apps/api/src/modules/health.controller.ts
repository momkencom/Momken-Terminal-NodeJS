import { Controller, Get } from "@nestjs/common";
import { getDatabase } from "../db";

@Controller()
export class HealthController {
  @Get("healthz")
  healthz() {
    const { sqlite } = getDatabase();
    sqlite.prepare("SELECT 1").get();
    return { status: "ok", engine: "nestjs", database: "sqlite" };
  }

  @Get("api/v1")
  apiRoot() {
    const { sqlite } = getDatabase();
    sqlite.prepare("SELECT 1").get();
    return {
      status: "ok",
      service: "momken-terminal-api",
      version: "0.3.0",
      database: "sqlite",
    };
  }
}
