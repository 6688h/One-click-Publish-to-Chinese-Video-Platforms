import { MEDIA_QUEUE, PUBLISH_QUEUE } from "@original-video/core";
import { prisma } from "@original-video/database";
import { ObjectStorage } from "@original-video/storage";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { processMedia } from "./media-processor.js";
import { processPublish } from "./publish-processor.js";
import { cleanupRetention, recoverStaleClaims } from "./maintenance.js";

const connection = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: null });
const storage = new ObjectStorage();
await storage.ensureBucket();

const publishQueue = new Queue(PUBLISH_QUEUE, { connection });
const mediaWorker = new Worker(MEDIA_QUEUE, (job) => processMedia(job, storage), {
  connection,
  concurrency: Number(process.env.MEDIA_CONCURRENCY ?? 1),
});
const publishWorker = new Worker(PUBLISH_QUEUE, (job) => processPublish(job, storage), {
  connection,
  concurrency: Number(process.env.PUBLISH_CONCURRENCY ?? 3),
});

mediaWorker.on("failed", (job, error) => console.error("media job failed", job?.id, error.message));
publishWorker.on("failed", (job, error) => console.error("publish job failed", job?.id, error.message));

async function recoverDueTargets() {
  await recoverStaleClaims();
  const targets = await prisma.publishTarget.findMany({
    where: { status: "SCHEDULED", batch: { scheduledAt: { lte: new Date() } } },
    select: { id: true },
    take: 200,
  });
  for (const target of targets) {
    await publishQueue.add("publish-target", { targetId: target.id, actor: "scheduler" }, {
      jobId: `recover-${target.id}-${Math.floor(Date.now() / 60_000)}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: 500,
      removeOnFail: 1_000,
    });
  }
}

const interval = setInterval(() => void recoverDueTargets(), 30_000);
const maintenanceInterval = setInterval(() => void cleanupRetention(storage), 6 * 60 * 60_000);
void recoverDueTargets();
void cleanupRetention(storage);

async function shutdown() {
  clearInterval(interval);
  clearInterval(maintenanceInterval);
  await Promise.all([mediaWorker.close(), publishWorker.close(), publishQueue.close()]);
  await connection.quit();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
