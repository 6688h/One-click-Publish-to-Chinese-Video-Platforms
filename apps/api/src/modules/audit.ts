import { Controller, Get, Injectable, Query } from "@nestjs/common";
import type { Prisma } from "@original-video/database";
import { Roles } from "../shared/auth.js";
import { PrismaService } from "../shared/infrastructure.js";

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  record(input: {
    entityType: string;
    entityId: string;
    action: string;
    actor: string;
    actorRole: string;
    details?: Prisma.InputJsonValue;
  }) {
    return this.prisma.auditEvent.create({ data: input });
  }

  list(entityType?: string, entityId?: string) {
    return this.prisma.auditEvent.findMany({
      where: { entityType, entityId },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }
}

@Controller("audit")
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles("ADMIN", "REVIEWER")
  list(@Query("entityType") entityType?: string, @Query("entityId") entityId?: string) {
    return this.audit.list(entityType, entityId);
  }
}

