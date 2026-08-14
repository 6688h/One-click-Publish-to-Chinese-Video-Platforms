import { BadRequestException, Body, Controller, Get, Inject, Injectable, NotFoundException, Param, Post, Query } from "@nestjs/common";
import { IsNotEmpty, IsString, IsUrl } from "class-validator";
import type { Queue } from "bullmq";
import { Actor, type ActorContext, Roles } from "../shared/auth.js";
import { PUBLISH_QUEUE_TOKEN, PrismaService, StorageService } from "../shared/infrastructure.js";
import { AuditService } from "./audit.js";

class CompleteManualDto {
  @IsUrl({ protocols: ["http", "https"], require_protocol: true }) publishedUrl!: string;
}

class FailManualDto {
  @IsString() @IsNotEmpty() reason!: string;
}

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @Inject(PUBLISH_QUEUE_TOKEN) private readonly publishQueue: Queue,
  ) {}

  list(status?: string) {
    return this.prisma.publishTarget.findMany({
      where: status ? { status: status as never } : undefined,
      include: {
        account: { select: { id: true, platform: true, displayName: true, mode: true } },
        batch: { include: { content: { include: { masterAsset: true, variants: true } } } },
      },
      orderBy: { updatedAt: "desc" },
      take: 500,
    });
  }

  async retry(id: string, actor: ActorContext) {
    const target = await this.prisma.publishTarget.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("找不到發布任務");
    if (target.status !== "FAILED") throw new BadRequestException("只有失敗任務可以重試");
    await this.prisma.publishTarget.update({
      where: { id }, data: { status: "SCHEDULED", errorCode: null, errorMessage: null },
    });
    await this.publishQueue.add("publish-target", { targetId: id, actor: actor.name }, {
      jobId: `retry-${id}-${Date.now()}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: 500,
      removeOnFail: 1_000,
    });
    await this.audit.record({
      entityType: "target", entityId: id, action: "PUBLISH_RETRY_QUEUED",
      actor: actor.name, actorRole: actor.role,
    });
    return { id, status: "SCHEDULED" };
  }

  async completeManual(id: string, dto: CompleteManualDto, actor: ActorContext) {
    const target = await this.prisma.publishTarget.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("找不到發布任務");
    if (target.status !== "AWAITING_MANUAL") throw new BadRequestException("該任務目前不在人工發布狀態");
    await this.prisma.publishTarget.update({
      where: { id },
      data: { status: "PUBLISHED", publishedUrl: dto.publishedUrl, publishedAt: new Date(), errorCode: null, errorMessage: null },
    });
    await this.reconcile(target.batchId);
    await this.audit.record({
      entityType: "target", entityId: id, action: "MANUAL_PUBLISH_COMPLETED",
      actor: actor.name, actorRole: actor.role, details: { publishedUrl: dto.publishedUrl },
    });
    return { id, status: "PUBLISHED", publishedUrl: dto.publishedUrl };
  }

  async confirmPlatformPublished(id: string, dto: CompleteManualDto, actor: ActorContext) {
    const target = await this.prisma.publishTarget.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("找不到發布任務");
    if (target.status !== "PLATFORM_REVIEW") throw new BadRequestException("該任務目前不在平台審核狀態");
    await this.prisma.publishTarget.update({
      where: { id },
      data: { status: "PUBLISHED", publishedUrl: dto.publishedUrl, publishedAt: new Date(), errorCode: null, errorMessage: null },
    });
    await this.reconcile(target.batchId);
    await this.audit.record({
      entityType: "target", entityId: id, action: "PLATFORM_REVIEW_CONFIRMED_PUBLISHED",
      actor: actor.name, actorRole: actor.role, details: { publishedUrl: dto.publishedUrl },
    });
    return { id, status: "PUBLISHED", publishedUrl: dto.publishedUrl };
  }

  async failManual(id: string, dto: FailManualDto, actor: ActorContext) {
    const target = await this.prisma.publishTarget.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("找不到發布任務");
    if (target.status !== "AWAITING_MANUAL") throw new BadRequestException("該任務目前不在人工發布狀態");
    await this.prisma.publishTarget.update({
      where: { id }, data: { status: "FAILED", errorCode: "MANUAL_FAILED", errorMessage: dto.reason },
    });
    await this.reconcile(target.batchId);
    await this.audit.record({
      entityType: "target", entityId: id, action: "MANUAL_PUBLISH_FAILED",
      actor: actor.name, actorRole: actor.role, details: { reason: dto.reason },
    });
    return { id, status: "FAILED" };
  }

  async packageDownload(id: string) {
    const target = await this.prisma.publishTarget.findUnique({ where: { id } });
    if (!target?.manualPackageKey) throw new NotFoundException("任務包尚未生成");
    return { url: await this.storage.signedDownloadUrl(target.manualPackageKey), expiresIn: 900 };
  }

  private async reconcile(batchId: string) {
    const batch = await this.prisma.distributionBatch.findUnique({ where: { id: batchId }, include: { targets: true } });
    if (!batch) return;
    const published = batch.targets.filter((target) => target.status === "PUBLISHED").length;
    const terminal = batch.targets.filter((target) => ["PUBLISHED", "FAILED", "CANCELLED"].includes(target.status)).length;
    if (published === batch.targets.length) {
      await this.prisma.$transaction([
        this.prisma.distributionBatch.update({ where: { id: batchId }, data: { status: "PUBLISHED" } }),
        this.prisma.contentItem.update({ where: { id: batch.contentId }, data: { status: "PUBLISHED" } }),
      ]);
    } else if (terminal === batch.targets.length) {
      await this.prisma.$transaction([
        this.prisma.distributionBatch.update({ where: { id: batchId }, data: { status: published ? "PARTIALLY_PUBLISHED" : "FAILED" } }),
        this.prisma.contentItem.update({ where: { id: batch.contentId }, data: { status: published ? "PARTIALLY_PUBLISHED" : "FAILED" } }),
      ]);
    }
  }
}

@Controller("tasks")
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  list(@Query("status") status?: string) { return this.tasks.list(status); }

  @Post(":id/retry")
  @Roles("ADMIN", "OPERATOR")
  retry(@Param("id") id: string, @Actor() actor: ActorContext) { return this.tasks.retry(id, actor); }

  @Post(":id/manual-complete")
  @Roles("ADMIN", "OPERATOR")
  complete(@Param("id") id: string, @Body() dto: CompleteManualDto, @Actor() actor: ActorContext) {
    return this.tasks.completeManual(id, dto, actor);
  }

  @Post(":id/manual-fail")
  @Roles("ADMIN", "OPERATOR")
  fail(@Param("id") id: string, @Body() dto: FailManualDto, @Actor() actor: ActorContext) {
    return this.tasks.failManual(id, dto, actor);
  }

  @Post(":id/review-complete")
  @Roles("ADMIN", "OPERATOR")
  reviewComplete(@Param("id") id: string, @Body() dto: CompleteManualDto, @Actor() actor: ActorContext) {
    return this.tasks.confirmPlatformPublished(id, dto, actor);
  }

  @Get(":id/package")
  package(@Param("id") id: string) { return this.tasks.packageDownload(id); }
}
