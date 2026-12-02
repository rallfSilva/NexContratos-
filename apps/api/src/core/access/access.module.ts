import { Global, Module } from '@nestjs/common';
import { AccessService } from './access.service';
import { ModuleGuard } from './module.guard';
import { PermissionGuard } from './permission.guard';
import { SegregationOfDutiesService } from './sod.service';

@Global()
@Module({
  providers: [AccessService, ModuleGuard, PermissionGuard, SegregationOfDutiesService],
  exports: [AccessService, ModuleGuard, PermissionGuard, SegregationOfDutiesService],
})
export class AccessModule {}
