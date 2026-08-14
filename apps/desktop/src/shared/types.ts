export const PLATFORMS = ["douyin", "kuaishou", "bilibili"] as const;
export type Platform = (typeof PLATFORMS)[number];
export type PublishStage = "waiting" | "preparing" | "uploading" | "review" | "simulated" | "failed";

export type VideoFrame = {
  id: string;
  time: number;
  dataUrl: string;
};

export type VideoSelection = {
  sessionId: string;
  name: string;
  duration: number;
  width: number;
  height: number;
  size: number;
  mediaUrl: string;
  frames: VideoFrame[];
};

export type PlatformStatus = {
  connected: boolean;
  displayName: string;
  missing: string[];
};

export type SettingsStatus = {
  mode: "sandbox" | "live";
  originalDeclarationAccepted: boolean;
  encryptionAvailable: boolean;
  platforms: Record<Platform, PlatformStatus>;
};

export type PlatformCredentialsInput = {
  clientKey?: string;
  clientSecret?: string;
  appId?: string;
  appSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  openId?: string;
  expiresAt?: string;
  tokenUrl?: string;
  uploadUrl?: string;
  publishUrl?: string;
};

export type SettingsInput = {
  mode?: "sandbox" | "live";
  originalDeclarationAccepted?: boolean;
  platforms?: Partial<Record<Platform, PlatformCredentialsInput>>;
};

export type PublishRequest = {
  sessionId: string;
  title: string;
  coverDataUrl: string;
  platforms: Platform[];
};

export type PublishProgress = {
  platform: Platform;
  stage: PublishStage;
  message: string;
  postId?: string;
  publishedUrl?: string;
};

export type PublishResponse = {
  results: PublishProgress[];
};
