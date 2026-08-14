export type Platform = "DOUYIN" | "KUAISHOU" | "BILIBILI" | "WECHAT_CHANNELS" | "XIAOHONGSHU";

export const platformLabels: Record<Platform, string> = {
  DOUYIN: "抖音",
  KUAISHOU: "快手",
  BILIBILI: "B站",
  WECHAT_CHANNELS: "視頻號",
  XIAOHONGSHU: "小紅書",
};

export const statusLabels: Record<string, string> = {
  DRAFT: "待權利確認",
  PROCESSING: "處理中",
  AWAITING_REVIEW: "待審核",
  SCHEDULED: "已排期",
  UPLOADING: "上傳中",
  PLATFORM_REVIEW: "平台審核中",
  AWAITING_MANUAL: "待人工發布",
  PARTIALLY_PUBLISHED: "部分完成",
  PUBLISHED: "已發布",
  FAILED: "失敗",
  CANCELLED: "已取消",
};

export type Account = {
  id: string;
  platform: Platform;
  displayName: string;
  externalAccountId?: string;
  mode: "AUTO" | "MANUAL";
  enabled: boolean;
  hasCredentials: boolean;
  tokenExpiresAt?: string;
};

export type Variant = {
  id: string;
  kind: "SHORT_VERTICAL" | "BILIBILI_STANDARD" | "COVER";
  sizeBytes: string;
  sha256: string;
};

export type Content = {
  id: string;
  title: string;
  description: string;
  topics: string[];
  editVersion: string;
  evidenceReference?: string;
  status: string;
  rightsConfirmedAt?: string;
  rightsConfirmedBy?: string;
  createdAt: string;
  missingRights?: string[];
  masterAsset: {
    sourceFileName: string;
    sha256: string;
    sizeBytes: string;
    width?: number;
    height?: number;
    durationSeconds?: number;
    captureDevice?: string;
    capturedAt?: string;
  };
  variants: Variant[];
  batches?: Array<{ id: string; scheduledAt: string; targets: Task[] }>;
};

export type Task = {
  id: string;
  platform: Platform;
  status: string;
  attempts: number;
  errorCode?: string;
  errorMessage?: string;
  publishedUrl?: string;
  platformPostId?: string;
  manualPackageKey?: string;
  updatedAt: string;
  account?: Pick<Account, "id" | "platform" | "displayName" | "mode">;
  batch?: { scheduledAt: string; content: Content };
};

