import { Global, Module } from '@nestjs/common';
import { AccessService } from './access.service';
import { EntitlementsService } from './entitlements.service';
import { ModuleGuard } from './module.guard';
import { PermissionGuard } from './permission.guard';
import { SegregationOfDutiesService } from './sod.service';

@Global()
@Module({
  providers: [
    AccessService,
    EntitlementsService,
    ModuleGuard,
    PermissionGuard,
    SegregationOfDutiesService,
  ],
  exports: [
    AccessService,
    EntitlementsService,
    ModuleGuard,
    PermissionGuard,
    SegregationOfDutiesService,
  ],
})
export class AccessModule {}
