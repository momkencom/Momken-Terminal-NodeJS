import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { getDatabase } from "./db";

async function bootstrap() {
  getDatabase();
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  const addr = process.env.API_ADDR?.trim() || "127.0.0.1:8081";
  const lastColon = addr.lastIndexOf(":");
  const host = lastColon > 0 ? addr.slice(0, lastColon) : "127.0.0.1";
  const port = lastColon >= 0 ? Number.parseInt(addr.slice(lastColon + 1), 10) || 8081 : 8081;

  await app.listen(port, host);
  console.log(`Momken Terminal NestJS API listening on http://${host}:${port}`);
}

void bootstrap();
