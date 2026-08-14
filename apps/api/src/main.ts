import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { mkdir } from "node:fs/promises";
import { AppModule } from "./app.module.js";

declare global {
  interface BigInt {
    toJSON(): string;
  }
}

BigInt.prototype.toJSON = function toJSON() {
  return this.toString();
};

async function bootstrap() {
  await mkdir(process.env.TEMP_DIR ?? "./tmp", { recursive: true });
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api");
  app.enableCors({ origin: process.env.WEB_URL ?? "http://localhost:3000" });
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  await app.listen(Number(process.env.PORT ?? 4000), "0.0.0.0");
}

void bootstrap();

