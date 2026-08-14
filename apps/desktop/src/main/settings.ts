import { app, safeStorage } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Platform, PlatformCredentialsInput, SettingsInput, SettingsStatus } from "../shared/types";

export type PlatformCredentials = PlatformCredentialsInput;

export type DesktopSettings = {
  mode: "sandbox" | "live";
  originalDeclarationAccepted: boolean;
  platforms: Record<Platform, PlatformCredentials>;
};

const EMPTY_SETTINGS: DesktopSettings = {
  mode: "sandbox",
  originalDeclarationAccepted: false,
  platforms: { douyin: {}, kuaishou: {}, bilibili: {} },
};

const CREDENTIAL_KEYS = [
  "clientKey", "clientSecret", "appId", "appSecret", "accessToken", "refreshToken", "openId",
  "expiresAt", "tokenUrl", "uploadUrl", "publishUrl",
] as const satisfies readonly (keyof PlatformCredentials)[];

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.secure.json");
}

function mergeNonEmpty(target: PlatformCredentials, patch: PlatformCredentialsInput) {
  const next = { ...target };
  for (const key of CREDENTIAL_KEYS) {
    const value = patch[key];
    if (typeof value === "string" && value.trim()) {
      if (value.length > 20_000) throw new Error("平台授权字段过长");
      if (["tokenUrl", "uploadUrl", "publishUrl"].includes(key) && new URL(value).protocol !== "https:") {
        throw new Error("平台接口必须使用 HTTPS 地址");
      }
      next[key] = value.trim();
    }
  }
  return next;
}

export async function loadSettings(): Promise<DesktopSettings> {
  try {
    const envelope = JSON.parse(await readFile(settingsPath(), "utf8")) as { data?: string };
    if (!envelope.data || !safeStorage.isEncryptionAvailable()) return structuredClone(EMPTY_SETTINGS);
    const decrypted = safeStorage.decryptString(Buffer.from(envelope.data, "base64"));
    const saved = JSON.parse(decrypted) as Partial<DesktopSettings>;
    return {
      mode: saved.mode === "live" ? "live" : "sandbox",
      originalDeclarationAccepted: saved.originalDeclarationAccepted === true,
      platforms: {
        douyin: saved.platforms?.douyin ?? {},
        kuaishou: saved.platforms?.kuaishou ?? {},
        bilibili: saved.platforms?.bilibili ?? {},
      },
    };
  } catch {
    return structuredClone(EMPTY_SETTINGS);
  }
}

export async function saveSettingsPatch(patch: SettingsInput): Promise<DesktopSettings> {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows 凭据加密当前不可用，无法安全保存平台授权信息");
  }
  const current = await loadSettings();
  const next: DesktopSettings = {
    mode: patch.mode === "live" || patch.mode === "sandbox" ? patch.mode : current.mode,
    originalDeclarationAccepted: typeof patch.originalDeclarationAccepted === "boolean" ? patch.originalDeclarationAccepted : current.originalDeclarationAccepted,
    platforms: { ...current.platforms },
  };
  for (const platform of ["douyin", "kuaishou", "bilibili"] as const) {
    const incoming = patch.platforms?.[platform];
    if (incoming) next.platforms[platform] = mergeNonEmpty(current.platforms[platform], incoming);
  }
  const encrypted = safeStorage.encryptString(JSON.stringify(next));
  await mkdir(path.dirname(settingsPath()), { recursive: true });
  await writeFile(settingsPath(), JSON.stringify({ version: 1, data: encrypted.toString("base64") }), "utf8");
  return next;
}

export function toSettingsStatus(settings: DesktopSettings): SettingsStatus {
  const required: Record<Platform, Array<[keyof PlatformCredentials, string]>> = {
    douyin: [["clientKey", "Client Key"], ["accessToken", "Access Token"], ["openId", "Open ID"]],
    kuaishou: [["appId", "App ID"], ["accessToken", "Access Token"]],
    bilibili: [["accessToken", "Access Token"], ["uploadUrl", "上传接口"], ["publishUrl", "发布接口"]],
  };
  const names: Record<Platform, string> = { douyin: "抖音", kuaishou: "快手", bilibili: "B站" };
  const platforms = Object.fromEntries((Object.keys(required) as Platform[]).map((platform) => {
    const missing = required[platform].filter(([key]) => !settings.platforms[platform][key]).map(([, label]) => label);
    return [platform, { displayName: names[platform], connected: missing.length === 0, missing }];
  })) as SettingsStatus["platforms"];
  return {
    mode: settings.mode,
    originalDeclarationAccepted: settings.originalDeclarationAccepted,
    encryptionAvailable: safeStorage.isEncryptionAvailable(),
    platforms,
  };
}
