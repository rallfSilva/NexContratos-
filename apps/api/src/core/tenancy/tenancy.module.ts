import { Global, Module } from '@nestjs/common';
import { IdentityService } from './identity.service';
import { TenancyGuard } from './tenancy.guard';
import { TenantDb } from './tenant-db.service';

@Global()
@Module({
  providers: [IdentityService, TenancyGuard, TenantDb],
  exports: [IdentityService, TenancyGuard, TenantDb],
})
export class TenancyModule {}
