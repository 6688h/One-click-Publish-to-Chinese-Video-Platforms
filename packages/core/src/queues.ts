export const MEDIA_QUEUE = "media-processing";
export const PUBLISH_QUEUE = "platform-publishing";

export type MediaJob = { contentId: string; actor: string };
export type PublishJob = { targetId: string; actor: string };

export const RETRY_BACKOFF_MS = [60_000, 300_000, 900_000, 3_600_000] as const;

