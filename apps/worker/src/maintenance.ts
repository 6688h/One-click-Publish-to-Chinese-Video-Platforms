import { prisma } from "@original-video/database";
import { ObjectStorage } from "@original-video/storage";
import { readdir, rm, stat } from "node:fs/promises";
import { join, parse, resolve } from "node:path";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export async function recoverStaleClaims() {
  await prisma.publishTarget.updateMany({
    where: {
      status: "UPLOADING",
      updatedAt: { lt: new Date(Date.now() - 15 * 60_000) },
    },
    data: {
      status: "SCHEDULED",
      errorCode: "STALE_CLAIM_RECOVERED",
      errorMessage: "Worker 中斷後由恢復掃描重新排隊",
    },
  });
}

export async function cleanupRetention(storage: ObjectStorage) {
  const expiredVariants = await prisma.assetVariant.findMany({
    where: { expiresAt: { lte: new Date() } },
    select: { id: true, objectKey: true },
    take: 200,
  });
  for (const variant of expiredVariants) {
    await storage.delete(variant.objectKey).catch(() => undefined);
    await prisma.assetVariant.delete({ where: { id: variant.id } });
  }

  const expiredPackages = await prisma.publishTarget.findMany({
    where: {
      manualPackageKey: { not: null },
      publishedAt: { lte: new Date(Date.now() - 30 * DAY) },
    },
    select: { id: true, manualPackageKey: true },
    take: 200,
  });
  for (const target of expiredPackages) {
    if (target.manualPackageKey) await storage.delete(target.manualPackageKey).catch(() => undefined);
    await prisma.publishTarget.update({ where: { id: target.id }, data: { manualPackageKey: null } });
  }

  await prisma.auditEvent.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 180 * DAY) } },
  });

  await cleanupTempDirectory();
}

async function cleanupTempDirectory() {
  const root = resolve(process.env.TEMP_DIR ?? "./tmp");
  if (root === parse(root).root) throw new Error("TEMP_DIR 不能指向磁碟根目錄");
  const allowedPrefixes = ["media-", "publish-", "package-", "import-"];
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!allowedPrefixes.some((prefix) => entry.name.startsWith(prefix))) continue;
    const path = join(root, entry.name);
    const info = await stat(path).catch(() => undefined);
    if (info && info.mtimeMs < Date.now() - DAY) {
      await rm(path, { recursive: entry.isDirectory(), force: true });
    }
  }
}

