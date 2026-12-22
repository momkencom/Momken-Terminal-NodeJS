import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { closeDatabase, initDatabase } from "./db";

async function bootstrap() {
  const { dialect } = await initDatabase();
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  const addr = process.env.API_ADDR?.trim() || "127.0.0.1:8081";
  const lastColon = addr.lastIndexOf(":");
  const host = lastColon > 0 ? addr.slice(0, lastColon) : "127.0.0.1";
  const port = lastColon >= 0 ? Number.parseInt(addr.slice(lastColon + 1), 10) || 8081 : 8081;

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void closeDatabase().finally(() => process.exit(0));
    });
  }

  await app.listen(port, host);
  console.log(`${process.env.APP_NAME?.trim() || "Momken Terminal"} NestJS API listening on http://${host}:${port} (db: ${dialect})`);
}

void bootstrap();
