import { openAsBlob } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import type { Platform, PublishProgress } from "../shared/types";
import { loadSettings, saveSettingsPatch, type DesktopSettings, type PlatformCredentials } from "./settings";

export type PublishContext = {
  platform: Platform;
  title: string;
  videoPath: string;
  coverPath: string;
};

type PublishResult = Omit<PublishProgress, "platform">;

class PlatformError extends Error {
  constructor(message: string, readonly retryable = false, readonly details?: unknown) {
    super(message);
  }
}

async function responseJson(response: Response): Promise<Record<string, any>> {
  const text = await response.text();
  try { return text ? JSON.parse(text) as Record<string, any> : {}; }
  catch { throw new PlatformError(`平台返回了无法识别的响应（HTTP ${response.status}）`, response.status >= 500, text.slice(0, 500)); }
}

function ensureOk(response: Response, raw: Record<string, any>, action: string) {
  const code = raw?.data?.error_code ?? raw?.error_code ?? raw?.result;
  const failed = code !== undefined && code !== 0 && code !== 1 && code !== "1";
  if (!response.ok || failed) {
    const detail = raw?.data?.description ?? raw?.description ?? raw?.error_msg ?? raw?.message ?? `HTTP ${response.status}`;
    const retryable = response.status === 429 || response.status >= 500 || [2100004, 28001005, 28001006].includes(Number(code));
    throw new PlatformError(`${action}失败：${detail}`, retryable, raw);
  }
}

function expiresSoon(credentials: PlatformCredentials) {
  if (!credentials.expiresAt) return false;
  const expiresAt = new Date(credentials.expiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt <= Date.now() + 5 * 60_000;
}

async function refreshToken(platform: Platform, credentials: PlatformCredentials) {
  if (!credentials.accessToken) throw new PlatformError("账号尚未完成官方授权");
  if (!expiresSoon(credentials)) return credentials.accessToken;
  if (!credentials.refreshToken) throw new PlatformError("平台授权已过期，请在设置中更新授权信息");

  let response: Response;
  if (platform === "douyin") {
    if (!credentials.clientKey) throw new PlatformError("抖音 Client Key 未配置");
    const url = new URL("https://open.douyin.com/oauth/refresh_token/");
    url.searchParams.set("client_key", credentials.clientKey);
    url.searchParams.set("refresh_token", credentials.refreshToken);
    url.searchParams.set("grant_type", "refresh_token");
    response = await fetch(url);
  } else if (platform === "kuaishou") {
    if (!credentials.appId || !credentials.appSecret) throw new PlatformError("快手 App ID 或 App Secret 未配置");
    const url = new URL("https://open.kuaishou.com/oauth2/refresh_token");
    url.searchParams.set("app_id", credentials.appId);
    url.searchParams.set("app_secret", credentials.appSecret);
    url.searchParams.set("refresh_token", credentials.refreshToken);
    url.searchParams.set("grant_type", "refresh_token");
    response = await fetch(url);
  } else {
    if (!credentials.tokenUrl || !credentials.clientKey || !credentials.clientSecret) {
      throw new PlatformError("B站 Token 刷新地址或应用凭据未配置");
    }
    response = await fetch(credentials.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: credentials.refreshToken,
        client_id: credentials.clientKey,
        client_secret: credentials.clientSecret,
      }),
    });
  }

  const raw = await responseJson(response);
  const data = raw.data && typeof raw.data === "object" ? raw.data : raw;
  if (!response.ok || !data.access_token) throw new PlatformError("刷新平台授权失败，请重新授权", false, raw);
  const update: PlatformCredentials = {
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : credentials.refreshToken,
    expiresAt: data.expires_in ? new Date(Date.now() + Number(data.expires_in) * 1_000).toISOString() : credentials.expiresAt,
  };
  await saveSettingsPatch({ platforms: { [platform]: update } });
  return update.accessToken!;
}

async function uploadDouyin(videoPath: string, credentials: PlatformCredentials, token: string) {
  if (!credentials.openId) throw new PlatformError("抖音授权缺少 Open ID");
  const info = await stat(videoPath);
  const openId = credentials.openId;
  if (info.size <= 50 * 1024 * 1024) {
    const form = new FormData();
    form.set("video", new Blob([await readFile(videoPath)], { type: "video/mp4" }), "video.mp4");
    const response = await fetch(`https://open.douyin.com/api/douyin/v1/video/upload_video/?open_id=${encodeURIComponent(openId)}`, {
      method: "POST", headers: { "access-token": token }, body: form,
    });
    const raw = await responseJson(response);
    ensureOk(response, raw, "抖音上传");
    const videoId = raw?.data?.video?.video_id;
    if (!videoId) throw new PlatformError("抖音上传成功，但没有返回 Video ID", false, raw);
    return String(videoId);
  }

  const initUrl = new URL("https://open.douyin.com/api/douyin/v1/video/init_video_part_upload/");
  initUrl.searchParams.set("open_id", openId);
  const initResponse = await fetch(initUrl, { method: "POST", headers: { "access-token": token, "content-type": "application/json" }, body: "{}" });
  const initRaw = await responseJson(initResponse);
  ensureOk(initResponse, initRaw, "抖音分片初始化");
  const uploadId = String(initRaw?.data?.upload_id ?? "");
  if (!uploadId) throw new PlatformError("抖音没有返回 Upload ID", false, initRaw);

  const handle = await open(videoPath, "r");
  const chunkSize = 20 * 1024 * 1024;
  try {
    let partNumber = 1;
    for (let position = 0; position < info.size; partNumber += 1) {
      let length = Math.min(chunkSize, info.size - position);
      const remainder = info.size - position - length;
      if (remainder > 0 && remainder < 5 * 1024 * 1024) length -= 5 * 1024 * 1024 - remainder;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      const form = new FormData();
      form.set("video", new Blob([buffer], { type: "video/mp4" }), `part-${partNumber}.mp4`);
      const url = new URL("https://open.douyin.com/api/douyin/v1/video/upload_video_part/");
      url.searchParams.set("open_id", openId);
      url.searchParams.set("upload_id", uploadId);
      url.searchParams.set("part_number", String(partNumber));
      const response = await fetch(url, { method: "POST", headers: { "access-token": token }, body: form });
      const raw = await responseJson(response);
      ensureOk(response, raw, "抖音分片上传");
      position += length;
    }
  } finally {
    await handle.close();
  }

  const completeUrl = new URL("https://open.douyin.com/api/douyin/v1/video/complete_video_part_upload/");
  completeUrl.searchParams.set("open_id", openId);
  completeUrl.searchParams.set("upload_id", uploadId);
  const completeResponse = await fetch(completeUrl, { method: "POST", headers: { "access-token": token, "content-type": "application/json" }, body: "{}" });
  const completeRaw = await responseJson(completeResponse);
  ensureOk(completeResponse, completeRaw, "抖音分片合并");
  const videoId = completeRaw?.data?.video?.video_id;
  if (!videoId) throw new PlatformError("抖音合并成功，但没有返回 Video ID", false, completeRaw);
  return String(videoId);
}

async function publishDouyin(context: PublishContext, credentials: PlatformCredentials): Promise<PublishResult> {
  const token = await refreshToken("douyin", credentials);
  const videoId = await uploadDouyin(context.videoPath, credentials, token);
  const url = new URL("https://open.douyin.com/api/douyin/v1/video/create_video/");
  url.searchParams.set("open_id", credentials.openId!);
  const response = await fetch(url, {
    method: "POST",
    headers: { "access-token": token, "content-type": "application/json" },
    body: JSON.stringify({ video_id: videoId, text: context.title.slice(0, 55), private_status: 0, cover_tsp: 1 }),
  });
  const raw = await responseJson(response);
  ensureOk(response, raw, "抖音发布");
  return { stage: "review", message: "已提交抖音，等待平台审核", postId: String(raw?.data?.video_id ?? raw?.data?.item_id ?? "") };
}

async function publishKuaishou(context: PublishContext, credentials: PlatformCredentials): Promise<PublishResult> {
  if (!credentials.appId) throw new PlatformError("快手 App ID 未配置");
  const token = await refreshToken("kuaishou", credentials);
  const start = new URL("https://open.kuaishou.com/openapi/photo/start_upload");
  start.searchParams.set("access_token", token);
  start.searchParams.set("app_id", credentials.appId);
  const startResponse = await fetch(start, { method: "POST" });
  const startRaw = await responseJson(startResponse);
  ensureOk(startResponse, startRaw, "快手上传初始化");
  const uploadToken = String(startRaw.upload_token ?? "");
  const endpointValue = typeof startRaw.endpoint === "string" ? startRaw.endpoint : "";
  if (!uploadToken || !endpointValue) throw new PlatformError("快手没有返回上传端点", false, startRaw);
  const endpoint = endpointValue.startsWith("http") ? endpointValue : `https://${endpointValue}`;
  const info = await stat(context.videoPath);
  const handle = await open(context.videoPath, "r");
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
      const raw = await responseJson(response);
      ensureOk(response, raw, "快手分片上传");
      fragmentCount += 1;
    }
  } finally {
    await handle.close();
  }

  const complete = new URL("/api/upload/complete", endpoint);
  complete.searchParams.set("upload_token", uploadToken);
  complete.searchParams.set("fragment_count", String(fragmentCount));
  const completeResponse = await fetch(complete, { method: "POST" });
  ensureOk(completeResponse, await responseJson(completeResponse), "快手合并上传");

  const publishUrl = new URL("https://open.kuaishou.com/openapi/photo/publish");
  publishUrl.searchParams.set("access_token", token);
  publishUrl.searchParams.set("app_id", credentials.appId);
  publishUrl.searchParams.set("upload_token", uploadToken);
  const form = new FormData();
  form.set("cover", new Blob([await readFile(context.coverPath)], { type: "image/jpeg" }), "cover.jpg");
  form.set("caption", context.title.slice(0, 2200));
  const publishResponse = await fetch(publishUrl, { method: "POST", body: form });
  const publishRaw = await responseJson(publishResponse);
  ensureOk(publishResponse, publishRaw, "快手发布");
  const video = publishRaw.video_info ?? {};
  return {
    stage: video.pending ? "review" : "review",
    message: video.pending ? "已提交快手，等待平台审核" : "已提交快手",
    postId: video.photo_id ? String(video.photo_id) : undefined,
    publishedUrl: video.play_url ? String(video.play_url) : undefined,
  };
}

async function publishBilibili(context: PublishContext, credentials: PlatformCredentials): Promise<PublishResult> {
  if (!credentials.uploadUrl || !credentials.publishUrl) throw new PlatformError("B站应用审核后的上传和发布接口尚未配置");
  const token = await refreshToken("bilibili", credentials);
  const form = new FormData();
  form.set("video", await openAsBlob(context.videoPath, { type: "video/mp4" }), "video.mp4");
  const uploadResponse = await fetch(credentials.uploadUrl, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
  const uploadRaw = await responseJson(uploadResponse);
  ensureOk(uploadResponse, uploadRaw, "B站上传");
  const resourceId = String(uploadRaw?.data?.file_id ?? uploadRaw?.data?.video_id ?? uploadRaw?.file_id ?? "");
  if (!resourceId) throw new PlatformError("B站上传成功，但没有返回稿件资源 ID", false, uploadRaw);
  const publishResponse = await fetch(credentials.publishUrl, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ resource_id: resourceId, title: context.title.slice(0, 80), description: context.title, original: true }),
  });
  const publishRaw = await responseJson(publishResponse);
  ensureOk(publishResponse, publishRaw, "B站发布");
  return { stage: "review", message: "已提交B站，等待平台审核", postId: String(publishRaw?.data?.aid ?? publishRaw?.data?.bvid ?? "") };
}

export async function publishToPlatform(context: PublishContext, settings?: DesktopSettings): Promise<PublishResult> {
  const current = settings ?? await loadSettings();
  if (current.mode === "sandbox") {
    return { stage: "simulated", message: "模拟完成（未向平台发送任何内容）" };
  }
  const credentials = current.platforms[context.platform];
  if (context.platform === "douyin") return publishDouyin(context, credentials);
  if (context.platform === "kuaishou") return publishKuaishou(context, credentials);
  return publishBilibili(context, credentials);
}
