import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from "class-validator";
import { MEDIA_QUEUE, assertRightsComplete, missingRights, type RightsDeclaration } from "@original-video/core";
import { Prisma, type Platform } from "@original-video/database";
import { sha256File } from "@original-video/storage";
import type { Queue } from "bullmq";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Actor, type ActorContext, Roles } from "../shared/auth.js";
import { MEDIA_QUEUE_TOKEN, PUBLISH_QUEUE_TOKEN, PrismaService, StorageService } from "../shared/infrastructure.js";
import { probeMedia } from "../shared/media.js";
import { assertImportUrl } from "../shared/import-url.js";
import { AuditService } from "./audit.js";

class RightsDto {
  @IsBoolean() shotByOwner!: boolean;
  @IsBoolean() editedByOwner!: boolean;
  @IsBoolean() publishingRightsOwned!: boolean;
  @IsBoolean() musicCleared!: boolean;
  @IsBoolean() portraitCleared!: boolean;
  @IsBoolean() locationCleared!: boolean;
  @IsBoolean() thirdPartyMaterialsCleared!: boolean;
}

class ImportContentDto {
  @IsString() @IsNotEmpty() sourceUrl!: string;
  @IsString() @IsNotEmpty() sourceFileName!: string;
  @IsString() @IsNotEmpty() title!: string;
  @IsString() @IsOptional() description?: string;
  @IsArray() @IsString({ each: true }) @IsOptional() topics?: string[];
  @IsString() @IsNotEmpty() editVersion!: string;
  @IsDateString() @IsOptional() capturedAt?: string;
  @IsString() @IsOptional() captureDevice?: string;
  @IsDateString() @IsOptional() exportedAt?: string;
  @IsString() @IsOptional() evidenceReference?: string;
}

class PlatformMetadataDto {
  @IsString() @IsOptional() title?: string;
  @IsString() @IsOptional() description?: string;
  @IsArray() @IsString({ each: true }) @IsOptional() topics?: string[];
  @IsBoolean() @IsOptional() declareOriginal?: boolean;
}

class ScheduleTargetDto {
  @IsString() @IsNotEmpty() accountId!: string;
  @IsObject() @ValidateNested() @Type(() => PlatformMetadataDto) @IsOptional()
  metadataOverride?: PlatformMetadataDto;
}

class ScheduleContentDto {
  @IsDateString() scheduledAt!: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => ScheduleTargetDto)
  targets!: ScheduleTargetDto[];
}

type UploadFields = {
  title: string;
  description?: string;
  topics?: string;
  editVersion: string;
  capturedAt?: string;
  captureDevice?: string;
  exportedAt?: string;
  evidenceReference?: string;
};

function declarationFromContent(content: {
  rightsShotByOwner: boolean;
  rightsEditedByOwner: boolean;
  rightsPublishingOwned: boolean;
  rightsMusicCleared: boolean;
  rightsPortraitCleared: boolean;
  rightsLocationCleared: boolean;
  rightsThirdPartyCleared: boolean;
}): RightsDeclaration {
  return {
    shotByOwner: content.rightsShotByOwner,
    editedByOwner: content.rightsEditedByOwner,
    publishingRightsOwned: content.rightsPublishingOwned,
    musicCleared: content.rightsMusicCleared,
    portraitCleared: content.rightsPortraitCleared,
    locationCleared: content.rightsLocationCleared,
    thirdPartyMaterialsCleared: content.rightsThirdPartyCleared,
  };
}

function safeFileName(value: string): string {
  return basename(value).replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(-180) || "video.mp4";
}

@Injectable()
export class ContentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @Inject(MEDIA_QUEUE_TOKEN) private readonly mediaQueue: Queue,
    @Inject(PUBLISH_QUEUE_TOKEN) private readonly publishQueue: Queue,
  ) {}

  list() {
    return this.prisma.contentItem.findMany({
      include: { masterAsset: true, variants: true, batches: { include: { targets: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  async get(id: string) {
    const content = await this.prisma.contentItem.findUnique({
      where: { id },
      include: {
        masterAsset: true,
        variants: true,
        batches: { include: { targets: { include: { account: true } } }, orderBy: { createdAt: "desc" } },
      },
    });
    if (!content) throw new NotFoundException("找不到內容");
    return { ...content, missingRights: missingRights(declarationFromContent(content)) };
  }

  async createFromUpload(file: Express.Multer.File, fields: UploadFields, actor: ActorContext) {
    if (!fields.title?.trim() || !fields.editVersion?.trim()) {
      throw new BadRequestException("標題與剪輯版本為必填");
    }
    return this.ingestFile(file.path, file.originalname, file.mimetype, fields, actor);
  }

  async createFromImport(dto: ImportContentDto, actor: ActorContext) {
    const url = assertImportUrl(dto.sourceUrl);
    const tempDir = process.env.TEMP_DIR ?? "./tmp";
    await mkdir(tempDir, { recursive: true });
    const path = join(tempDir, `import-${randomUUID()}-${safeFileName(dto.sourceFileName)}`);
    const response = await fetch(url, { redirect: "error" });
    if (!response.ok || !response.body) throw new BadRequestException(`素材下載失敗：HTTP ${response.status}`);
    const maxBytes = 4 * 1024 * 1024 * 1024;
    let bytes = 0;
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        callback(bytes > maxBytes ? new Error("素材超過 4GB 限制") : undefined, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body as never), limiter, createWriteStream(path));
    return this.ingestFile(path, dto.sourceFileName, response.headers.get("content-type") ?? "video/mp4", dto, actor);
  }

  private async ingestFile(
    path: string,
    originalName: string,
    mimeType: string,
    fields: Omit<ImportContentDto, "sourceUrl" | "sourceFileName"> | UploadFields,
    actor: ActorContext,
  ) {
    try {
      const [sha256, info, probe] = await Promise.all([sha256File(path), stat(path), probeMedia(path)]);
      let master = await this.prisma.masterAsset.findUnique({ where: { sha256 } });
      const reusedMaster = Boolean(master);
      if (!master) {
        const objectKey = `originals/${sha256}/${safeFileName(originalName)}`;
        await this.storage.putFile(objectKey, path, mimeType || "video/mp4");
        master = await this.prisma.masterAsset.create({
          data: {
            sourceFileName: originalName,
            objectKey,
            sha256,
            sizeBytes: BigInt(info.size),
            mimeType: mimeType || "video/mp4",
            width: probe.width,
            height: probe.height,
            durationSeconds: probe.durationSeconds,
            videoCodec: probe.videoCodec,
            audioCodec: probe.audioCodec,
            capturedAt: fields.capturedAt ? new Date(fields.capturedAt) : undefined,
            captureDevice: fields.captureDevice,
            exportedAt: fields.exportedAt ? new Date(fields.exportedAt) : undefined,
            metadata: probe.raw as Prisma.InputJsonValue,
          },
        });
      }
      const topics = Array.isArray(fields.topics)
        ? fields.topics
        : (fields.topics ?? "").split(",").map((item) => item.trim()).filter(Boolean);
      const content = await this.prisma.contentItem.create({
        data: {
          masterAssetId: master.id,
          title: fields.title.trim(),
          description: fields.description?.trim() ?? "",
          topics,
          editVersion: fields.editVersion.trim(),
          evidenceReference: fields.evidenceReference?.trim() || undefined,
        },
        include: { masterAsset: true },
      });
      await this.audit.record({
        entityType: "content",
        entityId: content.id,
        action: "ORIGINAL_MASTER_INGESTED",
        actor: actor.name,
        actorRole: actor.role,
        details: { sha256, sourceFileName: originalName, reusedMaster },
      });
      return content;
    } finally {
      await rm(path, { force: true });
    }
  }

  async confirmRights(id: string, dto: RightsDto, actor: ActorContext) {
    assertRightsComplete(dto);
    const content = await this.prisma.contentItem.update({
      where: { id },
      data: {
        rightsShotByOwner: dto.shotByOwner,
        rightsEditedByOwner: dto.editedByOwner,
        rightsPublishingOwned: dto.publishingRightsOwned,
        rightsMusicCleared: dto.musicCleared,
        rightsPortraitCleared: dto.portraitCleared,
        rightsLocationCleared: dto.locationCleared,
        rightsThirdPartyCleared: dto.thirdPartyMaterialsCleared,
        rightsConfirmedAt: new Date(),
        rightsConfirmedBy: actor.name,
      },
    }).catch(() => { throw new NotFoundException("找不到內容"); });
    await this.audit.record({
      entityType: "content", entityId: id, action: "RIGHTS_CONFIRMED",
      actor: actor.name, actorRole: actor.role, details: { ...dto } as Prisma.InputJsonValue,
    });
    return content;
  }

  async process(id: string, actor: ActorContext) {
    const content = await this.prisma.contentItem.findUnique({ where: { id } });
    if (!content) throw new NotFoundException("找不到內容");
    assertRightsComplete(declarationFromContent(content));
    if (content.status === "PROCESSING") throw new ConflictException("素材正在處理中");
    if (!["DRAFT", "AWAITING_REVIEW", "FAILED"].includes(content.status)) {
      throw new ConflictException("目前狀態不能重新生成平台版本");
    }
    await this.prisma.contentItem.update({ where: { id }, data: { status: "PROCESSING" } });
    await this.mediaQueue.add(MEDIA_QUEUE, { contentId: id, actor: actor.name }, {
      jobId: `media-${id}-${Date.now()}`,
      attempts: 3,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    });
    await this.audit.record({
      entityType: "content", entityId: id, action: "MEDIA_PROCESSING_QUEUED",
      actor: actor.name, actorRole: actor.role,
    });
    return { id, status: "PROCESSING" };
  }

  async schedule(id: string, dto: ScheduleContentDto, actor: ActorContext) {
    if (!dto.targets.length) throw new BadRequestException("至少選擇一個平台帳號");
    const content = await this.prisma.contentItem.findUnique({
      where: { id }, include: { masterAsset: true, variants: true },
    });
    if (!content) throw new NotFoundException("找不到內容");
    assertRightsComplete(declarationFromContent(content));
    if (content.status !== "AWAITING_REVIEW") throw new ConflictException("內容尚未完成平台版本處理");
    const accountIds = [...new Set(dto.targets.map((target) => target.accountId))];
    if (accountIds.length !== dto.targets.length) throw new BadRequestException("平台帳號不能重複");
    const accounts = await this.prisma.platformAccount.findMany({ where: { id: { in: accountIds }, enabled: true } });
    if (accounts.length !== accountIds.length) throw new BadRequestException("包含不存在或已停用的平台帳號");
    const scheduledAt = new Date(dto.scheduledAt);
    const keys = accounts.map((account) => `${content.masterAsset.sha256}:${content.editVersion}:${account.id}`);
    const existing = await this.prisma.publishTarget.findFirst({ where: { idempotencyKey: { in: keys } } });
    if (existing) throw new ConflictException("同一母版剪輯版本已經安排到其中一個帳號，不能重複發布");

    const batch = await this.prisma.$transaction(async (tx) => {
      const created = await tx.distributionBatch.create({
        data: {
          contentId: id,
          scheduledAt,
          approvedAt: new Date(),
          approvedBy: actor.name,
          targets: {
            create: accounts.map((account) => {
              const input = dto.targets.find((target) => target.accountId === account.id)!;
              return {
                accountId: account.id,
                platform: account.platform as Platform,
                idempotencyKey: `${content.masterAsset.sha256}:${content.editVersion}:${account.id}`,
                metadataOverride: input.metadataOverride as Prisma.InputJsonValue | undefined,
              };
            }),
          },
        },
        include: { targets: true },
      });
      await tx.contentItem.update({ where: { id }, data: { status: "SCHEDULED" } });
      return created;
    });

    const delay = Math.max(0, scheduledAt.getTime() - Date.now());
    await Promise.all(batch.targets.map((target) => this.publishQueue.add("publish-target", {
      targetId: target.id, actor: actor.name,
    }, {
      jobId: `publish-${target.id}`,
      delay,
      attempts: 5,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: 500,
      removeOnFail: 1_000,
    })));
    await this.audit.record({
      entityType: "batch", entityId: batch.id, action: "CONTENT_APPROVED_AND_SCHEDULED",
      actor: actor.name, actorRole: actor.role,
      details: { contentId: id, scheduledAt: scheduledAt.toISOString(), accountIds },
    });
    return batch;
  }

  async variantDownload(id: string, kind: string) {
    const variant = await this.prisma.assetVariant.findFirst({ where: { contentId: id, kind: kind as never } });
    if (!variant) throw new NotFoundException("找不到平台版本");
    return { url: await this.storage.signedDownloadUrl(variant.objectKey), expiresIn: 900 };
  }
}

@Controller("contents")
export class ContentsController {
  constructor(private readonly contents: ContentsService) {}

  @Get()
  list() { return this.contents.list(); }

  @Get(":id")
  get(@Param("id") id: string) { return this.contents.get(id); }

  @Post("upload")
  @Roles("ADMIN", "OPERATOR")
  @UseInterceptors(FileInterceptor("file", {
    dest: process.env.TEMP_DIR ?? "./tmp",
    limits: { fileSize: 4 * 1024 * 1024 * 1024 },
  }))
  upload(@UploadedFile() file: Express.Multer.File, @Body() fields: UploadFields, @Actor() actor: ActorContext) {
    if (!file) throw new BadRequestException("請選擇原創視頻母版");
    return this.contents.createFromUpload(file, fields, actor);
  }

  @Post("import")
  @Roles("ADMIN", "OPERATOR")
  import(@Body() dto: ImportContentDto, @Actor() actor: ActorContext) {
    return this.contents.createFromImport(dto, actor);
  }

  @Post(":id/rights")
  @Roles("ADMIN", "OPERATOR")
  rights(@Param("id") id: string, @Body() dto: RightsDto, @Actor() actor: ActorContext) {
    return this.contents.confirmRights(id, dto, actor);
  }

  @Post(":id/process")
  @Roles("ADMIN", "OPERATOR")
  process(@Param("id") id: string, @Actor() actor: ActorContext) {
    return this.contents.process(id, actor);
  }

  @Post(":id/schedule")
  @Roles("ADMIN", "REVIEWER")
  schedule(@Param("id") id: string, @Body() dto: ScheduleContentDto, @Actor() actor: ActorContext) {
    return this.contents.schedule(id, dto, actor);
  }

  @Get(":id/variants/:kind/download")
  download(@Param("id") id: string, @Param("kind") kind: string) {
    return this.contents.variantDownload(id, kind);
  }
}
