import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ProblemFilter } from '../common/problem/problem.filter';
import { AccessModule } from './access/access.module';
import { ModuleGuard } from './access/module.guard';
import { PermissionGuard } from './access/permission.guard';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { MeController } from './me/me.controller';
import { RolesController } from './roles/roles.controller';
import { TenancyGuard } from './tenancy/tenancy.guard';
import { TenancyModule } from './tenancy/tenancy.module';

/** NexMind Core: ordem dos guards globais = autenticação → órgão → módulo → permissão. */
@Module({
  imports: [AuthModule, TenancyModule, AccessModule],
  controllers: [MeController, RolesController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: TenancyGuard },
    { provide: APP_GUARD, useClass: ModuleGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class CoreModule {}
