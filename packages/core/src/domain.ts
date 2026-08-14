export const PLATFORMS = [
  "DOUYIN",
  "KUAISHOU",
  "BILIBILI",
  "WECHAT_CHANNELS",
  "XIAOHONGSHU",
] as const;

export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABELS: Record<Platform, string> = {
  DOUYIN: "抖音",
  KUAISHOU: "快手",
  BILIBILI: "B站",
  WECHAT_CHANNELS: "視頻號",
  XIAOHONGSHU: "小紅書",
};

export const AUTOMATIC_PLATFORMS: Platform[] = ["DOUYIN", "KUAISHOU", "BILIBILI"];
export const MANUAL_PLATFORMS: Platform[] = ["WECHAT_CHANNELS", "XIAOHONGSHU"];

export const CONTENT_STATUSES = [
  "DRAFT",
  "PROCESSING",
  "AWAITING_REVIEW",
  "SCHEDULED",
  "PARTIALLY_PUBLISHED",
  "PUBLISHED",
  "FAILED",
  "CANCELLED",
] as const;

export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const TARGET_STATUSES = [
  "SCHEDULED",
  "UPLOADING",
  "PLATFORM_REVIEW",
  "AWAITING_MANUAL",
  "PUBLISHED",
  "FAILED",
  "CANCELLED",
] as const;

export type TargetStatus = (typeof TARGET_STATUSES)[number];

export type RightsDeclaration = {
  shotByOwner: boolean;
  editedByOwner: boolean;
  publishingRightsOwned: boolean;
  musicCleared: boolean;
  portraitCleared: boolean;
  locationCleared: boolean;
  thirdPartyMaterialsCleared: boolean;
};

export const RIGHTS_FIELDS: Array<{ key: keyof RightsDeclaration; label: string }> = [
  { key: "shotByOwner", label: "視頻由本人拍攝" },
  { key: "editedByOwner", label: "視頻由本人剪輯" },
  { key: "publishingRightsOwned", label: "本人擁有完整發布權" },
  { key: "musicCleared", label: "音樂使用權已確認" },
  { key: "portraitCleared", label: "出鏡人物肖像權已確認" },
  { key: "locationCleared", label: "拍攝場地權利已確認" },
  { key: "thirdPartyMaterialsCleared", label: "字體及第三方素材權利已確認" },
];

export function missingRights(declaration: RightsDeclaration): string[] {
  return RIGHTS_FIELDS.filter(({ key }) => !declaration[key]).map(({ label }) => label);
}

export function assertRightsComplete(declaration: RightsDeclaration): void {
  const missing = missingRights(declaration);
  if (missing.length > 0) {
    throw new Error(`原創與權利確認未完成：${missing.join("、")}`);
  }
}

const contentTransitions: Record<ContentStatus, ContentStatus[]> = {
  DRAFT: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["AWAITING_REVIEW", "FAILED", "CANCELLED"],
  AWAITING_REVIEW: ["PROCESSING", "SCHEDULED", "CANCELLED"],
  SCHEDULED: ["PARTIALLY_PUBLISHED", "PUBLISHED", "FAILED", "CANCELLED"],
  PARTIALLY_PUBLISHED: ["PUBLISHED", "FAILED", "CANCELLED"],
  PUBLISHED: [],
  FAILED: ["PROCESSING", "SCHEDULED", "CANCELLED"],
  CANCELLED: [],
};

const targetTransitions: Record<TargetStatus, TargetStatus[]> = {
  SCHEDULED: ["UPLOADING", "AWAITING_MANUAL", "FAILED", "CANCELLED"],
  UPLOADING: ["PLATFORM_REVIEW", "PUBLISHED", "AWAITING_MANUAL", "FAILED"],
  PLATFORM_REVIEW: ["PUBLISHED", "FAILED"],
  AWAITING_MANUAL: ["PUBLISHED", "FAILED", "CANCELLED"],
  PUBLISHED: [],
  FAILED: ["SCHEDULED", "UPLOADING", "AWAITING_MANUAL", "CANCELLED"],
  CANCELLED: [],
};

export function assertContentTransition(from: ContentStatus, to: ContentStatus): void {
  if (!contentTransitions[from].includes(to)) {
    throw new Error(`內容狀態不能從 ${from} 變更為 ${to}`);
  }
}

export function assertTargetTransition(from: TargetStatus, to: TargetStatus): void {
  if (!targetTransitions[from].includes(to)) {
    throw new Error(`發布任務狀態不能從 ${from} 變更為 ${to}`);
  }
}

export type PlatformMetadata = {
  title: string;
  description: string;
  topics: string[];
  declareOriginal: boolean;
};

export const PLATFORM_LIMITS: Record<Platform, { title: number; description: number }> = {
  DOUYIN: { title: 1_000, description: 1_000 },
  KUAISHOU: { title: 220, description: 2_000 },
  BILIBILI: { title: 80, description: 2_000 },
  WECHAT_CHANNELS: { title: 1_000, description: 2_000 },
  XIAOHONGSHU: { title: 20, description: 1_000 },
};

export function buildCaption(metadata: PlatformMetadata, platform: Platform): string {
  const limits = PLATFORM_LIMITS[platform];
  const title = metadata.title.trim().slice(0, limits.title);
  const topics = metadata.topics
    .map((topic) => topic.replace(/^#/, "").trim())
    .filter(Boolean)
    .map((topic) => `#${topic}`)
    .join(" ");
  return [title, metadata.description.trim().slice(0, limits.description), topics]
    .filter(Boolean)
    .join("\n");
}

export type PlatformFailureCode =
  | "AUTH_REQUIRED"
  | "RATE_LIMITED"
  | "INVALID_MEDIA"
  | "INVALID_METADATA"
  | "REVIEW_REJECTED"
  | "PLATFORM_UNAVAILABLE"
  | "NOT_CONFIGURED"
  | "UNKNOWN";

export class PlatformFailure extends Error {
  constructor(
    public readonly code: PlatformFailureCode,
    message: string,
    public readonly retryable = false,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "PlatformFailure";
  }
}

