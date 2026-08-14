import { Controller, Get } from "@nestjs/common";
import { Public } from "../shared/auth.js";
import { PrismaService } from "../shared/infrastructure.js";

@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Public()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return {
      status: "ok",
      executionMode: process.env.PLATFORM_EXECUTION_MODE ?? "manual",
      now: new Date().toISOString(),
    };
  }
}

