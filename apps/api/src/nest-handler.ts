import "reflect-metadata";
import type { Express } from "express";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { initDatabase } from "./db";

const globalForNest = globalThis as typeof globalThis & {
  __momkenNestExpressPromise?: Promise<Express>;
};

export async function createNestExpressHandler(): Promise<Express> {
  await initDatabase();
  const app = await NestFactory.create(AppModule, {
    logger: ["error", "warn"],
  });
  app.enableShutdownHooks();
  await app.init();
  return app.getHttpAdapter().getInstance() as Express;
}

export function getNestExpressHandler(): Promise<Express> {
  if (!globalForNest.__momkenNestExpressPromise) {
    globalForNest.__momkenNestExpressPromise = createNestExpressHandler();
  }
  return globalForNest.__momkenNestExpressPromise;
}
