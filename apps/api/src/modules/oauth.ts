import { BadRequestException, Controller, Get, Injectable, Param, Query, Res } from "@nestjs/common";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sealSecret } from "@original-video/core";
import { Platform } from "@original-video/database";
import type { Response as ExpressResponse } from "express";
import { Public } from "../shared/auth.js";
import { PrismaService } from "../shared/infrastructure.js";

type OAuthConfig = {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
};

type SignedState = { accountId: string; platform: Platform; exp: number; nonce: string };

function oauthConfig(platform: Platform): OAuthConfig {
  if (platform === Platform.DOUYIN) return {
    clientId: process.env.DOUYIN_CLIENT_KEY ?? "",
    clientSecret: process.env.DOUYIN_CLIENT_SECRET ?? "",
    authorizeUrl: "https://open.douyin.com/platform/oauth/connect/",
    tokenUrl: "https://open.douyin.com/oauth/access_token/",
    scope: "video.create.bind",
  };
  if (platform === Platform.KUAISHOU) return {
    clientId: process.env.KUAISHOU_APP_ID ?? "",
    clientSecret: process.env.KUAISHOU_APP_SECRET ?? "",
    authorizeUrl: "https://open.kuaishou.com/oauth2/authorize",
    tokenUrl: "https://open.kuaishou.com/oauth2/access_token",
    scope: "user_video_publish",
  };
  if (platform === Platform.BILIBILI) return {
    clientId: process.env.BILIBILI_CLIENT_ID ?? "",
    clientSecret: process.env.BILIBILI_CLIENT_SECRET ?? "",
    authorizeUrl: process.env.BILIBILI_AUTHORIZE_URL ?? "",
    tokenUrl: process.env.BILIBILI_TOKEN_URL ?? "",
    scope: "video.publish",
  };
  throw new BadRequestException("該平台採用人工發布任務包，不需要 OAuth");
}

function signingKey(): string {
  const key = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!key) throw new BadRequestException("尚未配置 CREDENTIAL_ENCRYPTION_KEY");
  return key;
}

function signState(value: SignedState): string {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  const signature = createHmac("sha256", signingKey()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function verifyState(value: string): SignedState {
  const [payload, signature] = value.split(".");
  if (!payload || !signature) throw new BadRequestException("OAuth state 格式無效");
  const expected = createHmac("sha256", signingKey()).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new BadRequestException("OAuth state 簽名無效");
  }
  const state = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SignedState;
  if (state.exp < Date.now()) throw new BadRequestException("OAuth 授權請求已過期");
  return state;
}

@Injectable()
export class OAuthService {
  constructor(private readonly prisma: PrismaService) {}

  async start(platformValue: string, accountId: string): Promise<string> {
    const platform = platformValue as Platform;
    const account = await this.prisma.platformAccount.findUnique({ where: { id: accountId } });
    if (!account || account.platform !== platform) throw new BadRequestException("平台帳號不匹配");
    const config = oauthConfig(platform);
    if (!config.clientId || !config.clientSecret || !config.authorizeUrl || !config.tokenUrl) {
      throw new BadRequestException("該平台的官方應用資料尚未配置或尚未獲批");
    }
    const redirectUri = `${process.env.PUBLIC_API_URL ?? "http://localhost:4000"}/api/oauth/${platform}/callback`;
    const state = signState({ accountId, platform, exp: Date.now() + 10 * 60_000, nonce: randomBytes(16).toString("hex") });
    const url = new URL(config.authorizeUrl);
    url.searchParams.set(platform === Platform.DOUYIN ? "client_key" : platform === Platform.KUAISHOU ? "app_id" : "client_id", config.clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", config.scope);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    if (platform === Platform.KUAISHOU) url.searchParams.set("ua", "pc");
    return url.toString();
  }

  async callback(platformValue: string, code: string, signedState: string) {
    const platform = platformValue as Platform;
    const state = verifyState(signedState);
    if (state.platform !== platform) throw new BadRequestException("OAuth 回調平台不匹配");
    const config = oauthConfig(platform);
    const redirectUri = `${process.env.PUBLIC_API_URL ?? "http://localhost:4000"}/api/oauth/${platform}/callback`;
    let response: globalThis.Response;
    if (platform === Platform.KUAISHOU) {
      const url = new URL(config.tokenUrl);
      url.searchParams.set("app_id", config.clientId);
      url.searchParams.set("app_secret", config.clientSecret);
      url.searchParams.set("code", code);
      url.searchParams.set("grant_type", "authorization_code");
      response = await fetch(url);
    } else {
      const body = new URLSearchParams({
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      });
      body.set(platform === Platform.DOUYIN ? "client_key" : "client_id", config.clientId);
      body.set(platform === Platform.DOUYIN ? "client_secret" : "client_secret", config.clientSecret);
      response = await fetch(config.tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      });
    }
    const raw = await response.json() as Record<string, unknown>;
    const data = (raw.data && typeof raw.data === "object" ? raw.data : raw) as Record<string, unknown>;
    const accessToken = String(data.access_token ?? "");
    if (!response.ok || !accessToken) throw new BadRequestException(`平台未返回有效 access_token：${JSON.stringify(raw)}`);
    const expiresIn = Number(data.expires_in ?? 0);
    const scopes = Array.isArray(data.scopes) ? data.scopes : String(data.scope ?? "").split(/[ ,]+/).filter(Boolean);
    await this.prisma.platformAccount.update({
      where: { id: state.accountId },
      data: {
        encryptedAccessToken: sealSecret(accessToken),
        encryptedRefreshToken: data.refresh_token ? sealSecret(String(data.refresh_token)) : undefined,
        externalAccountId: String(data.open_id ?? data.mid ?? "") || undefined,
        tokenExpiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1_000) : undefined,
        scopes,
        credentialUpdatedAt: new Date(),
      },
    });
  }
}

@Controller("oauth")
export class OAuthController {
  constructor(private readonly oauth: OAuthService) {}

  @Get(":platform/start")
  async start(@Param("platform") platform: string, @Query("accountId") accountId: string, @Res() response: ExpressResponse) {
    response.redirect(await this.oauth.start(platform, accountId));
  }

  @Get(":platform/callback")
  @Public()
  async callback(
    @Param("platform") platform: string,
    @Query("code") code: string,
    @Query("state") state: string,
    @Res() response: ExpressResponse,
  ) {
    await this.oauth.callback(platform, code, state);
    response.redirect(`${process.env.WEB_URL ?? "http://localhost:3000"}/accounts?oauth=success`);
  }
}
