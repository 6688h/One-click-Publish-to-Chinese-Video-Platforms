import { buildCaption, openSecret, PlatformFailure, type PlatformMetadata } from "@original-video/core";
import { Platform, prisma, type PlatformAccount, type PublishTarget } from "@original-video/database";
import { ObjectStorage } from "@original-video/storage";
import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";

export type PublishContext = {
  target: PublishTarget;
  account: PlatformAccount;
  videoPath: string;
  coverPath: string;
  metadata: PlatformMetadata;
};

export type PublishResult = {
  status: "PLATFORM_REVIEW" | "PUBLISHED";
  platformPostId?: string;
  publishedUrl?: string;
  response: Record<string, unknown>;
};

function expectOk(response: Response, raw: Record<string, any>, platform: string) {
  const errorCode = raw?.data?.error_code ?? raw?.error_code ?? raw?.result;
  const explicitFailure = errorCode !== undefined && errorCode !== 0 && errorCode !== 1;
  if (!response.ok || explicitFailure) {
    const message = raw?.data?.description ?? raw?.description ?? raw?.error_msg ?? `HTTP ${response.status}`;
    const retryable = response.status === 429 || response.status >= 500 || [2100004, 28001005, 28001006].includes(Number(errorCode));
    throw new PlatformFailure(response.status === 401 ? "AUTH_REQUIRED" : retryable ? "PLATFORM_UNAVAILABLE" : "UNKNOWN", `${platform}：${message}`, retryable, raw);
  }
}

async function json(response: Response): Promise<Record<string, any>> {
  return response.json() as Promise<Record<string, any>>;
}

async function refreshIfNeeded(account: PlatformAccount): Promise<string> {
  if (!account.encryptedAccessToken) throw new PlatformFailure("AUTH_REQUIRED", "平台帳號尚未完成 OAuth 授權");
  if (!account.tokenExpiresAt || account.tokenExpiresAt.getTime() > Date.now() + 5 * 60_000) {
    return openSecret(account.encryptedAccessToken);
  }
  if (!account.encryptedRefreshToken) throw new PlatformFailure("AUTH_REQUIRED", "平台授權已過期，且沒有刷新憑據");
  const refreshToken = openSecret(account.encryptedRefreshToken);
  let response: Response;
  if (account.platform === Platform.KUAISHOU) {
    const url = new URL("https://open.kuaishou.com/oauth2/refresh_token");
    url.searchParams.set("app_id", process.env.KUAISHOU_APP_ID ?? "");
    url.searchParams.set("app_secret", process.env.KUAISHOU_APP_SECRET ?? "");
    url.searchParams.set("refresh_token", refreshToken);
    url.searchParams.set("grant_type", "refresh_token");
    response = await fetch(url);
  } else if (account.platform === Platform.DOUYIN) {
    const url = new URL("https://open.douyin.com/oauth/refresh_token/");
    url.searchParams.set("client_key", process.env.DOUYIN_CLIENT_KEY ?? "");
    url.searchParams.set("refresh_token", refreshToken);
    url.searchParams.set("grant_type", "refresh_token");
    response = await fetch(url);
  } else {
    const tokenUrl = process.env.BILIBILI_TOKEN_URL;
    if (!tokenUrl) throw new PlatformFailure("AUTH_REQUIRED", "B站 Token 刷新地址未按已获批文檔配置");
    response = await fetch(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: process.env.BILIBILI_CLIENT_ID ?? "",
        client_secret: process.env.BILIBILI_CLIENT_SECRET ?? "",
      }),
    });
  }
  const raw = await json(response);
  const data = (raw.data && typeof raw.data === "object" ? raw.data : raw) as Record<string, any>;
  if (!response.ok || !data.access_token) throw new PlatformFailure("AUTH_REQUIRED", "刷新平台授權失敗，請重新授權", false, raw);
  const { sealSecret } = await import("@original-video/core");
  await prisma.platformAccount.update({
    where: { id: account.id },
    data: {
      encryptedAccessToken: sealSecret(String(data.access_token)),
      encryptedRefreshToken: data.refresh_token ? sealSecret(String(data.refresh_token)) : account.encryptedRefreshToken,
      tokenExpiresAt: data.expires_in ? new Date(Date.now() + Number(data.expires_in) * 1_000) : undefined,
      credentialUpdatedAt: new Date(),
    },
  });
  return String(data.access_token);
}

async function douyinUpload(ctx: PublishContext, token: string): Promise<string> {
  if (!ctx.account.externalAccountId) throw new PlatformFailure("AUTH_REQUIRED", "抖音授權缺少 open_id");
  const info = await stat(ctx.videoPath);
  const query = `open_id=${encodeURIComponent(ctx.account.externalAccountId)}`;
  if (info.size <= 50 * 1024 * 1024) {
    const form = new FormData();
    form.set("video", new Blob([await readFile(ctx.videoPath)], { type: "video/mp4" }), "video.mp4");
    const response = await fetch(`https://open.douyin.com/api/douyin/v1/video/upload_video/?${query}`, {
      method: "POST", headers: { "access-token": token }, body: form,
    });
    const raw = await json(response);
    expectOk(response, raw, "抖音上傳");
    const videoId = raw?.data?.video?.video_id;
    if (!videoId) throw new PlatformFailure("UNKNOWN", "抖音上傳成功但未返回 video_id", false, raw);
    return String(videoId);
  }

  const initResponse = await fetch(`https://open.douyin.com/api/douyin/v1/video/init_video_part_upload/?${query}`, {
    method: "POST", headers: { "access-token": token, "content-type": "application/json" }, body: "{}",
  });
  const initRaw = await json(initResponse);
  expectOk(initResponse, initRaw, "抖音分片初始化");
  const uploadId = String(initRaw?.data?.upload_id ?? "");
  if (!uploadId) throw new PlatformFailure("UNKNOWN", "抖音未返回 upload_id", false, initRaw);
  const handle = await open(ctx.videoPath, "r");
  const chunkSize = 20 * 1024 * 1024;
  try {
    let partNumber = 1;
    for (let position = 0; position < info.size; partNumber += 1) {
      let length = Math.min(chunkSize, info.size - position);
      const remainder = info.size - position - length;
      if (remainder > 0 && remainder < 5 * 1024 * 1024) {
        length -= 5 * 1024 * 1024 - remainder;
      }
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      const form = new FormData();
      form.set("video", new Blob([buffer], { type: "video/mp4" }), `part-${partNumber}.mp4`);
      const url = new URL("https://open.douyin.com/api/douyin/v1/video/upload_video_part/");
      url.searchParams.set("open_id", ctx.account.externalAccountId);
      url.searchParams.set("upload_id", uploadId);
      url.searchParams.set("part_number", String(partNumber));
      const response = await fetch(url, { method: "POST", headers: { "access-token": token }, body: form });
      const raw = await json(response);
      expectOk(response, raw, "抖音分片上傳");
      position += length;
    }
  } finally {
    await handle.close();
  }
  const completeUrl = new URL("https://open.douyin.com/api/douyin/v1/video/complete_video_part_upload/");
  completeUrl.searchParams.set("open_id", ctx.account.externalAccountId);
  completeUrl.searchParams.set("upload_id", uploadId);
  const completeResponse = await fetch(completeUrl, {
    method: "POST", headers: { "access-token": token, "content-type": "application/json" }, body: "{}",
  });
  const completeRaw = await json(completeResponse);
  expectOk(completeResponse, completeRaw, "抖音分片完成");
  const videoId = completeRaw?.data?.video?.video_id;
  if (!videoId) throw new PlatformFailure("UNKNOWN", "抖音完成上傳但未返回 video_id", false, completeRaw);
  return String(videoId);
}

async function publishDouyin(ctx: PublishContext): Promise<PublishResult> {
  const token = await refreshIfNeeded(ctx.account);
  const videoId = await douyinUpload(ctx, token);
  const url = new URL("https://open.douyin.com/api/douyin/v1/video/create_video/");
  url.searchParams.set("open_id", ctx.account.externalAccountId!);
  const response = await fetch(url, {
    method: "POST",
    headers: { "access-token": token, "content-type": "application/json" },
    body: JSON.stringify({ video_id: videoId, text: buildCaption(ctx.metadata, "DOUYIN"), private_status: 0, cover_tsp: 1 }),
  });
  const raw = await json(response);
  expectOk(response, raw, "抖音發布");
  return { status: "PLATFORM_REVIEW", platformPostId: String(raw?.data?.video_id ?? raw?.data?.item_id ?? ""), response: raw };
}

async function publishKuaishou(ctx: PublishContext): Promise<PublishResult> {
  const token = await refreshIfNeeded(ctx.account);
  const appId = process.env.KUAISHOU_APP_ID;
  if (!appId) throw new PlatformFailure("NOT_CONFIGURED", "快手 app_id 尚未配置");
  const start = new URL("https://open.kuaishou.com/openapi/photo/start_upload");
  start.searchParams.set("access_token", token);
  start.searchParams.set("app_id", appId);
  const startResponse = await fetch(start, { method: "POST" });
  const startRaw = await json(startResponse);
  expectOk(startResponse, startRaw, "快手上傳初始化");
  const uploadToken = String(startRaw.upload_token ?? "");
  const endpointValue = typeof startRaw.endpoint === "string" ? startRaw.endpoint : "";
  if (!uploadToken || !endpointValue) throw new PlatformFailure("UNKNOWN", "快手未返回上傳端點", false, startRaw);
  const endpoint = endpointValue.startsWith("http") ? endpointValue : `http://${endpointValue}`;
  const info = await stat(ctx.videoPath);
  const handle = await open(ctx.videoPath, "r");
  const chunkSize = 20 * 1024 * 1024;
  let fragmentCount = 0;
  try {
    for (let position = 0; position < info.size; position += chunkSize) {
      const length = Math.min(chunkSize, info.size - position);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      const url = new URL("/api/upload/fragment", endpoint);
      url.searchParams.set("upload_token", uploadToken);
      url.searchParams.set("fragment_id", String(fragmentCount));
      const response = await fetch(url, { method: "POST", headers: { "content-type": "video/mp4" }, body: buffer });
      const raw = await json(response);
      expectOk(response, raw, "快手分片上傳");
      fragmentCount += 1;
    }
  } finally {
    await handle.close();
  }
  const complete = new URL("/api/upload/complete", endpoint);
  complete.searchParams.set("upload_token", uploadToken);
  complete.searchParams.set("fragment_count", String(fragmentCount));
  const completeResponse = await fetch(complete, { method: "POST" });
  const completeRaw = await json(completeResponse);
  expectOk(completeResponse, completeRaw, "快手完成上傳");

  const publishUrl = new URL("https://open.kuaishou.com/openapi/photo/publish");
  publishUrl.searchParams.set("access_token", token);
  publishUrl.searchParams.set("app_id", appId);
  publishUrl.searchParams.set("upload_token", uploadToken);
  const form = new FormData();
  form.set("cover", new Blob([await readFile(ctx.coverPath)], { type: "image/jpeg" }), "cover.jpg");
  form.set("caption", buildCaption(ctx.metadata, "KUAISHOU"));
  const publishResponse = await fetch(publishUrl, { method: "POST", body: form });
  const publishRaw = await json(publishResponse);
  expectOk(publishResponse, publishRaw, "快手發布");
  const video = publishRaw.video_info ?? {};
  return {
    status: video.pending ? "PLATFORM_REVIEW" : "PUBLISHED",
    platformPostId: String(video.photo_id ?? ""),
    publishedUrl: video.play_url ? String(video.play_url) : undefined,
    response: publishRaw,
  };
}

async function publishBilibili(ctx: PublishContext): Promise<PublishResult> {
  const token = await refreshIfNeeded(ctx.account);
  const uploadUrl = process.env.BILIBILI_UPLOAD_URL;
  const publishUrl = process.env.BILIBILI_PUBLISH_URL;
  if (!uploadUrl || !publishUrl) {
    throw new PlatformFailure("NOT_CONFIGURED", "B站接口地址需在應用獲批後按專屬文檔配置");
  }
  const form = new FormData();
  form.set("video", await openAsBlob(ctx.videoPath, { type: "video/mp4" }), "video.mp4");
  const uploadResponse = await fetch(uploadUrl, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
  const uploadRaw = await json(uploadResponse);
  expectOk(uploadResponse, uploadRaw, "B站上傳");
  const resourceId = String(uploadRaw?.data?.file_id ?? uploadRaw?.data?.video_id ?? uploadRaw?.file_id ?? "");
  if (!resourceId) throw new PlatformFailure("UNKNOWN", "B站上傳成功但未返回稿件資源 ID", false, uploadRaw);
  const publishResponse = await fetch(publishUrl, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      resource_id: resourceId,
      title: ctx.metadata.title.slice(0, 80),
      description: buildCaption(ctx.metadata, "BILIBILI"),
      original: ctx.metadata.declareOriginal,
    }),
  });
  const publishRaw = await json(publishResponse);
  expectOk(publishResponse, publishRaw, "B站發布");
  return { status: "PLATFORM_REVIEW", platformPostId: String(publishRaw?.data?.aid ?? publishRaw?.data?.bvid ?? ""), response: publishRaw };
}

export async function publishLive(ctx: PublishContext): Promise<PublishResult> {
  if (ctx.account.platform === Platform.DOUYIN) return publishDouyin(ctx);
  if (ctx.account.platform === Platform.KUAISHOU) return publishKuaishou(ctx);
  if (ctx.account.platform === Platform.BILIBILI) return publishBilibili(ctx);
  throw new PlatformFailure("NOT_CONFIGURED", "該平台只支援人工任務包");
}

export function sandboxResult(platform: Platform): PublishResult {
  return {
    status: "PLATFORM_REVIEW",
    platformPostId: `sandbox-${platform.toLowerCase()}-${randomUUID()}`,
    response: { simulated: true, notice: "本地沙盒結果，不代表平台已收到或發布作品" },
  };
}
