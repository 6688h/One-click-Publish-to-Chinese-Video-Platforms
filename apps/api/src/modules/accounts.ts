import { Body, Controller, Get, Injectable, NotFoundException, Param, Patch, Post } from "@nestjs/common";
import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString } from "class-validator";
import { sealSecret } from "@original-video/core";
import { AccountMode, Platform, Prisma } from "@original-video/database";
import { Actor, type ActorContext, Roles } from "../shared/auth.js";
import { PrismaService } from "../shared/infrastructure.js";
import { AuditService } from "./audit.js";

class CreateAccountDto {
  @IsEnum(Platform) platform!: Platform;
  @IsString() @IsNotEmpty() displayName!: string;
  @IsString() @IsOptional() externalAccountId?: string;
  @IsEnum(AccountMode) mode!: AccountMode;
}

class UpdateAccountDto {
  @IsString() @IsOptional() displayName?: string;
  @IsEnum(AccountMode) @IsOptional() mode?: AccountMode;
  @IsBoolean() @IsOptional() enabled?: boolean;
}

class CredentialDto {
  @IsString() @IsNotEmpty() accessToken!: string;
  @IsString() @IsOptional() refreshToken?: string;
  @IsString() @IsOptional() externalAccountId?: string;
  @IsString() @IsOptional() expiresAt?: string;
}

@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async list() {
    const accounts = await this.prisma.platformAccount.findMany({ orderBy: [{ platform: "asc" }, { createdAt: "asc" }] });
    return accounts.map(({ encryptedAccessToken, encryptedRefreshToken, ...account }) => ({
      ...account,
      hasCredentials: Boolean(encryptedAccessToken),
      hasRefreshToken: Boolean(encryptedRefreshToken),
    }));
  }

  async create(dto: CreateAccountDto, actor: ActorContext) {
    const account = await this.prisma.platformAccount.create({ data: dto });
    await this.audit.record({
      entityType: "account", entityId: account.id, action: "ACCOUNT_CREATED",
      actor: actor.name, actorRole: actor.role,
      details: { platform: dto.platform, mode: dto.mode, displayName: dto.displayName },
    });
    return account;
  }

  async update(id: string, dto: UpdateAccountDto, actor: ActorContext) {
    const account = await this.prisma.platformAccount.update({ where: { id }, data: dto })
      .catch(() => { throw new NotFoundException("找不到平台帳號"); });
    await this.audit.record({
      entityType: "account", entityId: id, action: "ACCOUNT_UPDATED",
      actor: actor.name, actorRole: actor.role, details: { ...dto } as Prisma.InputJsonValue,
    });
    return account;
  }

  async setCredential(id: string, dto: CredentialDto, actor: ActorContext) {
    const account = await this.prisma.platformAccount.update({
      where: { id },
      data: {
        encryptedAccessToken: sealSecret(dto.accessToken),
        encryptedRefreshToken: dto.refreshToken ? sealSecret(dto.refreshToken) : undefined,
        externalAccountId: dto.externalAccountId,
        tokenExpiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        credentialUpdatedAt: new Date(),
      },
    }).catch(() => { throw new NotFoundException("找不到平台帳號"); });
    await this.audit.record({
      entityType: "account", entityId: id, action: "OFFICIAL_CREDENTIAL_STORED",
      actor: actor.name, actorRole: actor.role,
      details: { platform: account.platform, hasRefreshToken: Boolean(dto.refreshToken) },
    });
    return { id, platform: account.platform, hasCredentials: true };
  }
}

@Controller("accounts")
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  list() { return this.accounts.list(); }

  @Post()
  @Roles("ADMIN")
  create(@Body() dto: CreateAccountDto, @Actor() actor: ActorContext) {
    return this.accounts.create(dto, actor);
  }

  @Patch(":id")
  @Roles("ADMIN")
  update(@Param("id") id: string, @Body() dto: UpdateAccountDto, @Actor() actor: ActorContext) {
    return this.accounts.update(id, dto, actor);
  }

  @Post(":id/credentials")
  @Roles("ADMIN")
  credential(@Param("id") id: string, @Body() dto: CredentialDto, @Actor() actor: ActorContext) {
    return this.accounts.setCredential(id, dto, actor);
  }
}
