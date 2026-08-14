import { app, BrowserWindow, dialog, ipcMain, net, protocol } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MediaManager } from "./media";
import { publishToPlatform } from "./platforms";
import { loadSettings, saveSettingsPatch, toSettingsStatus } from "./settings";
import { PLATFORMS, type Platform, type PublishProgress, type PublishRequest, type SettingsInput } from "../shared/types";

protocol.registerSchemesAsPrivileged([{
  scheme: "media",
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}]);

let mainWindow: BrowserWindow | null = null;
let media: MediaManager;
const publishing = new Set<string>();

function emit(progress: PublishProgress) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("publish:progress", progress);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "发生未知错误";
}

function assertPlatform(value: unknown): value is Platform {
  return typeof value === "string" && (PLATFORMS as readonly string[]).includes(value);
}

function validatePublishRequest(value: unknown): PublishRequest {
  if (!value || typeof value !== "object") throw new Error("发布请求无效");
  const input = value as Partial<PublishRequest>;
  if (typeof input.sessionId !== "string" || !media.get(input.sessionId)) throw new Error("视频会话已失效，请重新选择视频");
  if (typeof input.title !== "string" || !input.title.trim()) throw new Error("请输入视频标题");
  if (input.title.trim().length > 200) throw new Error("视频标题不能超过 200 个字符");
  if (typeof input.coverDataUrl !== "string" || input.coverDataUrl.length > 22_000_000) throw new Error("封面数据无效");
  if (!Array.isArray(input.platforms) || input.platforms.length === 0 || !input.platforms.every(assertPlatform)) throw new Error("请至少选择一个发布平台");
  return {
    sessionId: input.sessionId,
    title: input.title.trim(),
    coverDataUrl: input.coverDataUrl,
    platforms: [...new Set(input.platforms)],
  };
}

function createWindow() {
  const preload = path.join(__dirname, "preload.js");
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 840,
    minWidth: 980,
    minHeight: 700,
    show: false,
    backgroundColor: "#f4f5f7",
    title: "原创一键发布",
    autoHideMenuBar: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed = process.env.VITE_DEV_SERVER_URL ? url.startsWith(process.env.VITE_DEV_SERVER_URL) : url.startsWith("file:");
    if (!allowed) event.preventDefault();
  });
  if (process.env.VITE_DEV_SERVER_URL) void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  else void mainWindow.loadFile(path.join(__dirname, "..", "dist-renderer", "index.html"));
}

function registerIpc() {
  ipcMain.handle("video:select", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "选择本人拍摄剪辑的原创视频",
      properties: ["openFile"],
      filters: [{ name: "视频文件", extensions: ["mp4", "mov", "mkv", "m4v", "avi", "webm"] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return media.open(result.filePaths[0]);
  });

  ipcMain.handle("video:open-path", async (_event, filePath: unknown) => {
    if (typeof filePath !== "string" || !filePath) throw new Error("拖入的视频路径无效");
    return media.open(filePath);
  });

  ipcMain.handle("settings:get", async () => toSettingsStatus(await loadSettings()));
  ipcMain.handle("settings:save", async (_event, input: SettingsInput) => {
    if (!input || typeof input !== "object") throw new Error("设置内容无效");
    return toSettingsStatus(await saveSettingsPatch(input));
  });

  ipcMain.handle("publish:start", async (_event, raw: unknown) => {
    const request = validatePublishRequest(raw);
    const settings = await loadSettings();
    if (!settings.originalDeclarationAccepted) throw new Error("请先确认这是本人拍摄剪辑且拥有发布权的视频");
    if (settings.mode === "live") {
      const status = toSettingsStatus(settings);
      const unavailable = request.platforms.filter((platform) => !status.platforms[platform].connected);
      if (unavailable.length) throw new Error(`${unavailable.map((platform) => status.platforms[platform].displayName).join("、")}尚未完成官方接口配置`);
    }
    const activeKeys = request.platforms.map((platform) => `${request.sessionId}:${platform}`);
    if (activeKeys.some((key) => publishing.has(key))) throw new Error("该视频正在发布，请不要重复点击");
    activeKeys.forEach((key) => publishing.add(key));

    try {
      request.platforms.forEach((platform) => emit({ platform, stage: "preparing", message: "正在准备视频和封面" }));
      const [videoPath, coverPath] = await Promise.all([
        media.prepareVideo(request.sessionId),
        media.saveCover(request.sessionId, request.coverDataUrl),
      ]);
      const results = await Promise.all(request.platforms.map(async (platform): Promise<PublishProgress> => {
        emit({ platform, stage: "uploading", message: settings.mode === "sandbox" ? "正在执行本地模拟" : "正在通过官方接口上传" });
        try {
          const result = await publishToPlatform({ platform, title: request.title, videoPath, coverPath }, settings);
          const progress = { platform, ...result };
          emit(progress);
          return progress;
        } catch (error) {
          const progress: PublishProgress = { platform, stage: "failed", message: errorMessage(error) };
          emit(progress);
          return progress;
        }
      }));
      return { results };
    } finally {
      activeKeys.forEach((key) => publishing.delete(key));
    }
  });
}

app.whenReady().then(async () => {
  media = new MediaManager();
  await media.cleanupExpired();
  protocol.handle("media", (request) => {
    const url = new URL(request.url);
    if (url.host !== "video") return new Response("Not found", { status: 404 });
    const session = media.get(url.pathname.replace(/^\//, ""));
    if (!session) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(session.videoPath).toString(), { headers: request.headers });
  });
  registerIpc();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error) => {
  void dialog.showErrorBox("启动失败", errorMessage(error));
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
