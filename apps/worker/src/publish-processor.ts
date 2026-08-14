import { AUTOMATIC_PLATFORMS, MANUAL_PLATFORMS, PlatformFailure, buildCaption, type PlatformMetadata } from "@original-video/core";
import { AccountMode, Platform, Prisma, prisma, VariantKind } from "@original-video/database";
import { ObjectStorage } from "@original-video/storage";
import type { Job } from "bullmq";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { buildManualPackage } from "./manual-package.js";
import { publishLive, sandboxResult } from "./platform-adapters.js";

type PublishJobData = { targetId: string; actor: string };

async function reconcile(batchId: string) {
  const batch = await prisma.distributionBatch.findUnique({ where: { id: batchId }, include: { targets: true } });
  if (!batch) return;
  const published = batch.targets.filter((target) => target.status === "PUBLISHED").length;
  const terminal = batch.targets.filter((target) => ["PUBLISHED", "FAILED", "CANCELLED"].includes(target.status)).length;
  const active = batch.targets.some((target) => ["UPLOADING", "PLATFORM_REVIEW", "AWAITING_MANUAL"].includes(target.status));
  if (published === batch.targets.length) {
    await prisma.$transaction([
      prisma.distributionBatch.update({ where: { id: batchId }, data: { status: "PUBLISHED" } }),
      prisma.contentItem.update({ where: { id: batch.contentId }, data: { status: "PUBLISHED" } }),
    ]);
  } else if (terminal === batch.targets.length) {
    await prisma.$transaction([
      prisma.distributionBatch.update({ where: { id: batchId }, data: { status: published ? "PARTIALLY_PUBLISHED" : "FAILED" } }),
      prisma.contentItem.update({ where: { id: batch.contentId }, data: { status: published ? "PARTIALLY_PUBLISHED" : "FAILED" } }),
    ]);
  } else if (active) {
    await prisma.distributionBatch.update({ where: { id: batchId }, data: { status: "RUNNING" } });
  }
}

async function switchToManual(targetId: string, reason: string, storage: ObjectStorage) {
  const packageKey = await buildManualPackage(targetId, storage);
  await prisma.publishTarget.update({
    where: { id: targetId },
    data: {
      status: "AWAITING_MANUAL",
      manualPackageKey: packageKey,
      errorCode: null,
      errorMessage: reason,
    },
  });
}

export async function processPublish(job: Job<PublishJobData>, storage: ObjectStorage) {
  const target = await prisma.publishTarget.findUnique({
    where: { id: job.data.targetId },
    include: {
      account: true,
      batch: { include: { content: { include: { masterAsset: true, variants: true } } } },
    },
  });
  if (!target || target.status !== "SCHEDULED") return;
  if (target.batch.scheduledAt.getTime() > Date.now() + 1_000) return;

  const content = target.batch.content;
  const platform = target.platform as Platform;
  const metadataOverride = (target.metadataOverride ?? {}) as Partial<PlatformMetadata>;
  const metadata: PlatformMetadata = {
    title: metadataOverride.title ?? content.title,
    description: metadataOverride.description ?? content.description,
    topics: metadataOverride.topics ?? (content.topics as string[]),
    declareOriginal: metadataOverride.declareOriginal ?? true,
  };
  if (metadata.declareOriginal && !content.rightsConfirmedAt) {
    throw new PlatformFailure("INVALID_METADATA", "未完成原創權利確認，不能申報原創");
  }

  const claim = await prisma.publishTarget.updateMany({
    where: { id: target.id, status: "SCHEDULED" },
    data: { status: "UPLOADING", attempts: { increment: 1 }, lastAttemptAt: new Date(), errorCode: null, errorMessage: null },
  });
  if (claim.count !== 1) return;
  const mode = process.env.PLATFORM_EXECUTION_MODE ?? "manual";
  const forcedManual = target.account.mode === AccountMode.MANUAL
    || MANUAL_PLATFORMS.includes(platform)
    || mode === "manual"
    || (mode === "live" && !target.account.encryptedAccessToken);
  try {
    if (forcedManual) {
      const reason = MANUAL_PLATFORMS.includes(platform)
        ? "該平台首期採用官方客戶端人工發布"
        : !target.account.encryptedAccessToken
          ? "官方 OAuth 尚未完成，已安全降級為人工發布"
          : "目前執行模式設定為人工發布";
      await switchToManual(target.id, reason, storage);
    } else if (mode === "sandbox" && AUTOMATIC_PLATFORMS.includes(platform)) {
      const result = sandboxResult(platform);
      await prisma.publishTarget.update({
        where: { id: target.id },
        data: { status: result.status, platformPostId: result.platformPostId, platformResponse: result.response as Prisma.InputJsonValue },
      });
    } else {
      const workDir = join(process.env.TEMP_DIR ?? "./tmp", `publish-${target.id}-${randomUUID()}`);
      await mkdir(workDir, { recursive: true });
      try {
        const preferredKind = platform === Platform.BILIBILI ? VariantKind.BILIBILI_STANDARD : VariantKind.SHORT_VERTICAL;
        const video = content.variants.find((variant) => variant.kind === preferredKind);
        const cover = content.variants.find((variant) => variant.kind === VariantKind.COVER);
        if (!video || !cover) throw new PlatformFailure("INVALID_MEDIA", "找不到平台視頻或封面版本");
        const videoPath = join(workDir, "video.mp4");
        const coverPath = join(workDir, "cover.jpg");
        await Promise.all([storage.downloadToFile(video.objectKey, videoPath), storage.downloadToFile(cover.objectKey, coverPath)]);
        const result = await publishLive({ target, account: target.account, videoPath, coverPath, metadata });
        await prisma.publishTarget.update({
          where: { id: target.id },
          data: {
            status: result.status,
            platformPostId: result.platformPostId,
            publishedUrl: result.publishedUrl,
            publishedAt: result.status === "PUBLISHED" ? new Date() : undefined,
            platformResponse: result.response as Prisma.InputJsonValue,
          },
        });
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    }
    await prisma.auditEvent.create({ data: {
      entityType: "target", entityId: target.id, action: "PUBLISH_DISPATCHED",
      actor: job.data.actor, actorRole: "OPERATOR",
      details: { platform, mode, caption: buildCaption(metadata, platform) },
    } });
    await reconcile(target.batchId);
  } catch (error) {
    const failure = error instanceof PlatformFailure
      ? error
      : new PlatformFailure("UNKNOWN", error instanceof Error ? error.message : String(error), false);
    if (failure.code === "NOT_CONFIGURED" || failure.code === "AUTH_REQUIRED") {
      await switchToManual(target.id, failure.message, storage);
      await reconcile(target.batchId);
      return;
    }
    await prisma.publishTarget.update({
      where: { id: target.id },
      data: { status: "FAILED", errorCode: failure.code, errorMessage: failure.message, platformResponse: failure.details as Prisma.InputJsonValue | undefined },
    });
    await prisma.auditEvent.create({ data: {
      entityType: "target", entityId: target.id, action: "PUBLISH_FAILED",
      actor: job.data.actor, actorRole: "OPERATOR",
      details: { platform, code: failure.code, message: failure.message, retryable: failure.retryable },
    } });
    await reconcile(target.batchId);
    if (failure.retryable) {
      await prisma.publishTarget.update({ where: { id: target.id }, data: { status: "SCHEDULED" } });
      throw failure;
    }
  }
}
