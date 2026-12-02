import { Module } from '@nestjs/common';
import { AccessModule } from '../../core/access/access.module';
import { CoreModule } from '../../core/core.module';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { ContractAccess } from './contract-access.service';
import { ContractsController } from './contracts.controller';
import { ContractsExtensions } from './contracts-extensions';
import { DesignationsController } from './designations.controller';
import { SuppliersController } from './suppliers.controller';

/** Produto NexContratos: fornecedores, contratos e designações (fase 02B). */
@Module({
  imports: [CoreModule, AccessModule, TenancyModule],
  controllers: [SuppliersController, ContractsController, DesignationsController],
  providers: [ContractAccess, ContractsExtensions],
  exports: [ContractAccess],
})
export class ContractsModule {}
