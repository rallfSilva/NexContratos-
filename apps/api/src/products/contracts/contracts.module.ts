import { Module } from '@nestjs/common';
import { AccessModule } from '../../core/access/access.module';
import { CoreModule } from '../../core/core.module';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { ContractAccess } from './contract-access.service';
import { ContractsController } from './contracts.controller';
import { ContractsExtensions } from './contracts-extensions';
import { DesignationsController } from './designations.controller';
import { SupplierRegistryController } from './supplier-registry.controller';
import { SupplierRegistryService } from './supplier-registry.service';
import { SuppliersController } from './suppliers.controller';

/** Produto NexContratos: fornecedores (cadastro completo), contratos e designações. */
@Module({
  imports: [CoreModule, AccessModule, TenancyModule],
  controllers: [
    SuppliersController,
    SupplierRegistryController,
    ContractsController,
    DesignationsController,
  ],
  providers: [ContractAccess, ContractsExtensions, SupplierRegistryService],
  exports: [ContractAccess],
})
export class ContractsModule {}
