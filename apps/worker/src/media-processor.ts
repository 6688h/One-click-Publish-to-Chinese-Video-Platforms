import { prisma, VariantKind } from "@original-video/database";
import { ObjectStorage, sha256File } from "@original-video/storage";
import type { Job } from "bullmq";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

type MediaJobData = { contentId: string; actor: string };

async function run(executable: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk.toString()));
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(stderr.slice(-4_000) || `${executable} exited ${code}`)));
  });
}

async function saveVariant(input: {
  contentId: string;
  kind: VariantKind;
  path: string;
  objectKey: string;
  mimeType: string;
  width?: number;
  height?: number;
  durationSeconds?: number | null;
}, storage: ObjectStorage) {
  const [sha256, info] = await Promise.all([sha256File(input.path), stat(input.path)]);
  await storage.putFile(input.objectKey, input.path, input.mimeType);
  await prisma.assetVariant.upsert({
    where: { contentId_kind: { contentId: input.contentId, kind: input.kind } },
    create: {
      contentId: input.contentId,
      kind: input.kind,
      objectKey: input.objectKey,
      sha256,
      sizeBytes: BigInt(info.size),
      mimeType: input.mimeType,
      width: input.width,
      height: input.height,
      durationSeconds: input.durationSeconds,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000),
    },
    update: {
      objectKey: input.objectKey,
      sha256,
      sizeBytes: BigInt(info.size),
      mimeType: input.mimeType,
      width: input.width,
      height: input.height,
      durationSeconds: input.durationSeconds,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000),
    },
  });
}

export async function processMedia(job: Job<MediaJobData>, storage: ObjectStorage) {
  const content = await prisma.contentItem.findUnique({
    where: { id: job.data.contentId },
    include: { masterAsset: true },
  });
  if (!content) return;
  if (content.status !== "PROCESSING") return;

  const workDir = join(process.env.TEMP_DIR ?? "./tmp", `media-${content.id}-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  const input = join(workDir, "original");
  const shortVideo = join(workDir, "short-vertical.mp4");
  const bilibiliVideo = join(workDir, "bilibili.mp4");
  const cover = join(workDir, "cover.jpg");
  const ffmpeg = process.env.FFMPEG_PATH ?? "ffmpeg";
  try {
    await storage.downloadToFile(content.masterAsset.objectKey, input);
    await run(ffmpeg, [
      "-y", "-i", input,
      "-filter_complex",
      "[0:v]split=2[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=40:20[bg2];[fg]scale=1080:1920:force_original_aspect_ratio=decrease[fg2];[bg2][fg2]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]",
      "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-preset", "medium", "-crf", "21",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", shortVideo,
    ]);
    await run(ffmpeg, [
      "-y", "-i", input, "-vf", "scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p",
      "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264", "-preset", "medium", "-crf", "20",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", bilibiliVideo,
    ]);
    await run(ffmpeg, [
      "-y", "-ss", "1", "-i", input, "-frames:v", "1",
      "-vf", "scale=1080:1440:force_original_aspect_ratio=decrease,pad=1080:1440:(ow-iw)/2:(oh-ih)/2:color=111318",
      "-q:v", "2", cover,
    ]);

    const baseKey = `variants/${content.id}/${Date.now()}`;
    await saveVariant({
      contentId: content.id, kind: VariantKind.SHORT_VERTICAL, path: shortVideo,
      objectKey: `${baseKey}/short-vertical.mp4`, mimeType: "video/mp4",
      width: 1080, height: 1920, durationSeconds: content.masterAsset.durationSeconds,
    }, storage);
    await saveVariant({
      contentId: content.id, kind: VariantKind.BILIBILI_STANDARD, path: bilibiliVideo,
      objectKey: `${baseKey}/bilibili.mp4`, mimeType: "video/mp4",
      durationSeconds: content.masterAsset.durationSeconds,
    }, storage);
    await saveVariant({
      contentId: content.id, kind: VariantKind.COVER, path: cover,
      objectKey: `${baseKey}/cover.jpg`, mimeType: "image/jpeg", width: 1080, height: 1440,
    }, storage);

    await prisma.$transaction([
      prisma.contentItem.update({ where: { id: content.id }, data: { status: "AWAITING_REVIEW" } }),
      prisma.auditEvent.create({ data: {
        entityType: "content", entityId: content.id, action: "PLATFORM_VARIANTS_READY",
        actor: job.data.actor, actorRole: "OPERATOR",
        details: { variants: ["SHORT_VERTICAL", "BILIBILI_STANDARD", "COVER"], masterSha256: content.masterAsset.sha256 },
      } }),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.$transaction([
      prisma.contentItem.update({ where: { id: content.id }, data: { status: "FAILED" } }),
      prisma.auditEvent.create({ data: {
        entityType: "content", entityId: content.id, action: "MEDIA_PROCESSING_FAILED",
        actor: job.data.actor, actorRole: "OPERATOR", details: { message },
      } }),
    ]);
    throw error;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

