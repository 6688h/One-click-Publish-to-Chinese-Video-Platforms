import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  createParamDecorator,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";

export type LocalRole = "ADMIN" | "OPERATOR" | "REVIEWER";
export type ActorContext = { name: string; role: LocalRole };

const ROLES_KEY = "roles";
const PUBLIC_KEY = "public";

export const Roles = (...roles: LocalRole[]) => SetMetadata(ROLES_KEY, roles);
export const Public = () => SetMetadata(PUBLIC_KEY, true);

declare module "express" {
  interface Request {
    actor?: ActorContext;
  }
}

@Injectable()
export class LocalRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [context.getHandler(), context.getClass()])) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();
    const allowHeaders = process.env.ALLOW_ROLE_HEADER === "true";
    const headerRole = request.header("x-local-role") as LocalRole | undefined;
    const role = allowHeaders && headerRole ? headerRole : (process.env.LOCAL_ROLE as LocalRole) ?? "ADMIN";
    const name = allowHeaders && request.header("x-local-actor")
      ? request.header("x-local-actor")!
      : process.env.LOCAL_ACTOR ?? "local-owner";

    if (!(["ADMIN", "OPERATOR", "REVIEWER"] as string[]).includes(role)) {
      throw new ForbiddenException("無效的本地角色");
    }
    request.actor = { name, role };
    const roles = this.reflector.getAllAndOverride<LocalRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (roles && !roles.includes(role)) throw new ForbiddenException("目前角色沒有執行此操作的權限");
    return true;
  }
}

export const Actor = createParamDecorator((_data, context: ExecutionContext): ActorContext => {
  const request = context.switchToHttp().getRequest<Request>();
  return request.actor ?? { name: "local-owner", role: "ADMIN" };
});

