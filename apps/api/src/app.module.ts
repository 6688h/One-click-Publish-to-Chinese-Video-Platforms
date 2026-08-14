import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccountsController, AccountsService } from "./modules/accounts.js";
import { AuditController, AuditService } from "./modules/audit.js";
import { ContentsController, ContentsService } from "./modules/contents.js";
import { HealthController } from "./modules/health.js";
import { OAuthController, OAuthService } from "./modules/oauth.js";
import { TasksController, TasksService } from "./modules/tasks.js";
import { LocalRolesGuard } from "./shared/auth.js";
import { InfrastructureModule } from "./shared/infrastructure.js";

@Module({
  imports: [InfrastructureModule],
  controllers: [
    HealthController,
    ContentsController,
    AccountsController,
    TasksController,
    AuditController,
    OAuthController,
  ],
  providers: [
    ContentsService,
    AccountsService,
    TasksService,
    AuditService,
    OAuthService,
    { provide: APP_GUARD, useClass: LocalRolesGuard },
  ],
})
export class AppModule {}

