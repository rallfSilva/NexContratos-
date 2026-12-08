import { Global, Module } from '@nestjs/common';
import { AccessLogService } from '../audit/access-log.service';
import { IdentityService } from './identity.service';
import { TenancyGuard } from './tenancy.guard';
import { TenantDb } from './tenant-db.service';

@Global()
@Module({
  // O log de acesso fica aqui porque o TenancyGuard registra o acesso negado do portal.
  providers: [IdentityService, TenancyGuard, TenantDb, AccessLogService],
  exports: [IdentityService, TenancyGuard, TenantDb, AccessLogService],
})
export class TenancyModule {}
