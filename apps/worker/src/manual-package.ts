import { buildCaption, PLATFORM_LABELS, type Platform, type PlatformMetadata } from "@original-video/core";
import { prisma, VariantKind } from "@original-video/database";
import { ObjectStorage } from "@original-video/storage";
import archiver from "archiver";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

export async function buildManualPackage(targetId: string, storage: ObjectStorage): Promise<string> {
  const target = await prisma.publishTarget.findUnique({
    where: { id: targetId },
    include: {
      account: true,
      batch: { include: { content: { include: { masterAsset: true, variants: true } } } },
    },
  });
  if (!target) throw new Error("找不到發布任務");
  const content = target.batch.content;
  const platform = target.platform as Platform;
  const metadataOverride = (target.metadataOverride ?? {}) as Partial<PlatformMetadata>;
  const metadata: PlatformMetadata = {
    title: metadataOverride.title ?? content.title,
    description: metadataOverride.description ?? content.description,
    topics: metadataOverride.topics ?? (content.topics as string[]),
    declareOriginal: metadataOverride.declareOriginal ?? true,
  };
  const preferredKind = platform === "BILIBILI" ? VariantKind.BILIBILI_STANDARD : VariantKind.SHORT_VERTICAL;
  const video = content.variants.find((variant) => variant.kind === preferredKind);
  const cover = content.variants.find((variant) => variant.kind === VariantKind.COVER);
  if (!video || !cover) throw new Error("平台視頻或封面版本不存在");

  const workDir = join(process.env.TEMP_DIR ?? "./tmp", `package-${target.id}-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  const videoPath = join(workDir, "video.mp4");
  const coverPath = join(workDir, "cover.jpg");
  const zipPath = join(workDir, "publish-package.zip");
  try {
    await Promise.all([
      storage.downloadToFile(video.objectKey, videoPath),
      storage.downloadToFile(cover.objectKey, coverPath),
    ]);
    const archive = archiver("zip", { zlib: { level: 6 } });
    const output = createWriteStream(zipPath);
    archive.pipe(output);
    archive.file(videoPath, { name: "video.mp4" });
    archive.file(coverPath, { name: "cover.jpg" });
    archive.append(buildCaption(metadata, platform), { name: "caption.txt" });
    archive.append(
      [
        "原創內容聲明",
        "",
        "本人確認本視頻由本人拍攝、本人剪輯，且本人擁有完整發布權。",
        "背景音樂、出鏡人物、拍攝場地、字體及其他第三方素材的權利均已確認。",
        `母版 SHA-256：${content.masterAsset.sha256}`,
        `剪輯版本：${content.editVersion}`,
        `確認人：${content.rightsConfirmedBy ?? "未記錄"}`,
        `確認時間：${content.rightsConfirmedAt?.toISOString() ?? "未記錄"}`,
      ].join("\n"),
      { name: "original-declaration.txt" },
    );
    archive.append(JSON.stringify({
      targetId: target.id,
      platform,
      platformLabel: PLATFORM_LABELS[platform],
      account: target.account.displayName,
      scheduledAt: target.batch.scheduledAt.toISOString(),
      metadata,
      master: {
        fileName: content.masterAsset.sourceFileName,
        sha256: content.masterAsset.sha256,
        capturedAt: content.masterAsset.capturedAt,
        captureDevice: content.masterAsset.captureDevice,
      },
    }, null, 2), { name: "metadata.json" });
    archive.append(
      `請使用 ${PLATFORM_LABELS[platform]} 官方客戶端發布。\n發布成功後回到系統填寫作品連結。\n禁止使用本任務包進行搬運或未授權發布。\n`,
      { name: "README.txt" },
    );
    const closed = new Promise<void>((resolve, reject) => {
      output.once("close", resolve);
      archive.once("error", reject);
    });
    await archive.finalize();
    await closed;
    const objectKey = `manual-packages/${target.id}/publish-package.zip`;
    await storage.putFile(objectKey, zipPath, "application/zip");
    return objectKey;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

