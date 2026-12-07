import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ProblemFilter } from '../common/problem/problem.filter';
import { AccessLogService } from './audit/access-log.service';
import { AccessLogsController } from './audit/access-logs.controller';
import { AuditController } from './audit/audit.controller';
import { AuditService } from './audit/audit.service';
import { FieldCrypto } from '../common/crypto/field-crypto.service';
import { FilesService } from './files/files.service';
import { OBJECT_STORAGE, S3ObjectStorage } from './files/object-storage';
import { IDENTITY_PROVISIONER } from './identity-provider/identity-provisioner';
import { KeycloakAdminService } from './identity-provider/keycloak-admin.service';
import { CoatOfArmsController } from './organization/coat-of-arms.controller';
import { OrganizationController } from './organization/organization.controller';
import { OrgUnitsController } from './organization/org-units.controller';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';
import { NotificationsController } from './notifications/notifications.controller';
import { OutboxService } from './outbox/outbox.service';
import { SettingsController } from './settings/settings.controller';
import { AccessModule } from './access/access.module';
import { ModuleGuard } from './access/module.guard';
import { PermissionGuard } from './access/permission.guard';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { RateLimitGuard } from './rate-limit/rate-limit.guard';
import { RateLimiterService } from './rate-limit/rate-limiter.service';
import { PlatformController } from './platform/platform.controller';
import { PlatformIntegrationsController } from './platform/platform-integrations.controller';
import { PlatformAiController } from './platform/platform-ai.controller';
import { PlatformDb } from './platform/platform-db.service';
import { PlatformAuditService } from './platform/platform-audit.service';
import { PlatformTenantsController } from './platform/platform-tenants.controller';
import { PlatformPlansController } from './platform/platform-plans.controller';
import { PlatformOperationsController } from './platform/platform-operations.controller';
import { PlanUsageController } from './access/plan-usage.controller';
import { SupportAccessController } from './access/support-access.controller';
import { PlatformSupportController } from './platform/platform-support.controller';
import { PlatformSubscriptionsController } from './platform/platform-subscriptions.controller';
import {
  PlatformAuditController,
  PlatformTeamController,
} from './platform/platform-team.controller';
import { PlatformGuard } from './platform/platform.guard';
import { MeController } from './me/me.controller';
import { RolesController } from './roles/roles.controller';
import { SearchController } from './search/search.controller';
import { DashboardController } from './dashboard/dashboard.controller';
import { ExtensionRegistry } from './extensions/extension-registry';
import { TenancyGuard } from './tenancy/tenancy.guard';
import { TenancyModule } from './tenancy/tenancy.module';

/** NexMind Core: ordem dos guards globais = autenticação → plataforma → órgão → módulo → permissão. */
@Module({
  imports: [AuthModule, TenancyModule, AccessModule],
  exports: [
    AuditService,
    OutboxService,
    AccessLogService,
    ExtensionRegistry,
    FieldCrypto,
    FilesService,
  ],
  controllers: [
    MeController,
    RolesController,
    AuditController,
    AccessLogsController,
    SettingsController,
    NotificationsController,
    UsersController,
    OrganizationController,
    CoatOfArmsController,
    OrgUnitsController,
    PlatformController,
    PlatformIntegrationsController,
    PlatformAiController,
    PlatformTeamController,
    PlatformTenantsController,
    PlatformPlansController,
    PlatformOperationsController,
    PlanUsageController,
    SupportAccessController,
    PlatformSupportController,
    PlatformSubscriptionsController,
    PlatformAuditController,
    SearchController,
    DashboardController,
  ],
  providers: [
    AuditService,
    ExtensionRegistry,
    FieldCrypto,
    FilesService,
    { provide: OBJECT_STORAGE, useClass: S3ObjectStorage },
    UsersService,
    { provide: IDENTITY_PROVISIONER, useClass: KeycloakAdminService },
    PlatformDb,
    PlatformAuditService,
    AccessLogService,
    OutboxService,
    RateLimiterService,
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: PlatformGuard },
    { provide: APP_GUARD, useClass: TenancyGuard },
    { provide: APP_GUARD, useClass: ModuleGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class CoreModule {}
