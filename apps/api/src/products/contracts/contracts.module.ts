import { APP_GUARD } from '@nestjs/core';
import { PortalAccess } from './portal/portal-access.service';
import { PortalNotifier } from './portal/portal-notify';
import { PortalAdminController } from './portal/portal-admin.controller';
import { PortalSharingController } from './portal/portal-sharing.controller';
import { ObligationsController } from './obligations/obligations.controller';
import { ContractorRequestsController } from './portal/contractor-requests.controller';
import { PortalCommunicationsController } from './portal/portal-communications.controller';
import { PortalNotificationsController } from './portal/portal-notifications.controller';
import { PortalWorkController } from './portal/portal-work.controller';
import {
  PortalInvoiceLinkController,
  PortalMeasurementsController,
} from './portal/portal-measurements.controller';
import { PortalController } from './portal/portal.controller';
import { PortalGuard } from './portal/portal.guard';
import { PortalIdentityService } from './portal/portal-identity.service';
import { ContractChangesController } from './changes/changes.controller';
import { AiSettingsController } from './ai/ai-settings.controller';
import { AiDocumentsController } from './ai/ai-documents.controller';
import { AssistantController } from './ai/assistant.controller';
import { AssistantService } from './ai/assistant.service';
import { AnalysisController } from './ai/analysis.controller';
import { AnalysisService } from './ai/analysis.service';
import { DraftController } from './ai/draft.controller';
import { DraftService } from './ai/draft.service';
import { AttentionController } from './attention/attention.controller';
import { AiService, aiProvidersFactory } from './ai/ai.service';
import { DocumentAccess } from './documents/document-access.service';
import { DocumentSettingsController } from './documents/document-settings.controller';
import { DocumentsController } from './documents/documents.controller';
import { WorkflowDefinitionsController } from './workflows/workflow-definitions.controller';
import { WorkflowEngine } from './workflows/workflow-engine.service';
import { WorkflowInstancesController } from './workflows/workflow-instances.controller';
import { MyTasksController } from './my-tasks/my-tasks.controller';
import { GovernanceController } from './reports/governance.controller';
import { ReportBuilderController } from './reports/report-builder.controller';
import { ReportCenterController } from './reports/report-center.controller';
import { DocumentsExtensions } from './documents/documents-extensions';
import { GeneralDocumentsController } from './documents/general-documents.controller';
import { DocumentProcessingController } from './documents/document-processing.controller';
import { DocumentRetentionController } from './documents/document-retention.controller';
import { ContractInstrumentsController } from './changes/instruments.controller';
import { ChangeSettingsController } from './changes/change-settings.controller';
import { PriceAdjustmentsController } from './changes/adjustments.controller';
import { ChangeDocumentsController } from './changes/change-documents.controller';
import { CostSheetsController } from './changes/cost-sheets.controller';
import { Module } from '@nestjs/common';
import { PncpSettingsController } from './pncp/pncp-settings.controller';
import { PncpConsultaController } from './pncp/pncp-consulta.controller';
import { PncpPublicClient } from './pncp/pncp-public.client';
import { PncpOperationsController } from './pncp/pncp-operations.controller';
import { PncpPreparer } from './pncp/pncp-preparer.service';
import { PriceRegistrationProceduresController } from './price-registrations/pr-procedures.controller';
import { PriceRegistrationDocumentsController } from './price-registrations/price-registration-documents.controller';
import { PriceRegistrationReportsController } from './price-registrations/price-registration-reports.controller';
import { PriceRegistrationRequestsController } from './price-registrations/pr-requests.controller';
import { PriceRegistrationStructureController } from './price-registrations/price-registration-structure.controller';
import { PriceRegistrationSettingsController } from './price-registrations/price-registration-settings.controller';
import { PriceRegistrationsController } from './price-registrations/price-registrations.controller';
import { PriceRegistrationAccess } from './price-registrations/shared';
import { AccessModule } from '../../core/access/access.module';
import { CoreModule } from '../../core/core.module';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { ContractAccess } from './contract-access.service';
import { ContractClassificationsController } from './contract-classifications.controller';
import { ContractDocumentsController } from './contract-documents.controller';
import { ContractItemsController } from './contract-items.controller';
import { ContractOverviewController } from './contract-overview.controller';
import { ContractTimeline } from './contract-timeline.service';
import { ContractsController } from './contracts.controller';
import { ContractsExtensions } from './contracts-extensions';
import { DesignationsController } from './designations.controller';
import { CommitmentsController } from './finance/commitments.controller';
import { FinanceMeasurementsController } from './finance/finance-measurements.controller';
import { FinanceBalancesController } from './finance/balances.controller';
import { FinanceDashboardController } from './finance/dashboard.controller';
import { FinanceFilesController } from './finance/finance-files.controller';
import { FinanceReportsController } from './finance/finance-reports.controller';
import { GlosasController } from './finance/glosas.controller';
import { InvoicesController } from './finance/invoices.controller';
import { LiquidationsController } from './finance/liquidations.controller';
import { PaymentsController } from './finance/payments.controller';
import { ChecklistTemplatesController } from './inspection/checklist-templates.controller';
import { IdempotencyService } from './inspection/idempotency.service';
import { InspectionPlansController } from './inspection/inspection-plans.controller';
import { CommunicationsController } from './inspection/communications.controller';
import { FieldPanelController } from './inspection/field-panel.controller';
import { CorrectiveActionsController } from './inspection/corrective-actions.controller';
import { EvidencesController } from './inspection/evidences.controller';
import { MeasurementsController } from './inspection/measurements.controller';
import { OccurrencesController } from './inspection/occurrences.controller';
import { InspectionReportsController } from './inspection/reports.controller';
import { InspectionsController } from './inspection/inspections.controller';
import { SupplierRegistryController } from './supplier-registry.controller';
import { SupplierRegistryService } from './supplier-registry.service';
import { SuppliersController } from './suppliers.controller';

/**
 * Produto NexContratos: fornecedores, contratos (itens, valores, classificação, linha do tempo),
 * designações, fiscalização (planos, modelos de checklist e inspeções) e acompanhamento
 * financeiro (empenhos, notas, liquidações, pagamentos e glosas).
 */
@Module({
  imports: [CoreModule, AccessModule, TenancyModule],
  controllers: [
    SuppliersController,
    PncpSettingsController,
    PncpConsultaController,
    PncpOperationsController,
    SupplierRegistryController,
    ContractsController,
    ContractItemsController,
    ContractClassificationsController,
    ContractDocumentsController,
    ContractOverviewController,
    DesignationsController,
    InspectionPlansController,
    ChecklistTemplatesController,
    InspectionsController,
    EvidencesController,
    OccurrencesController,
    CorrectiveActionsController,
    CommunicationsController,
    FieldPanelController,
    MeasurementsController,
    InspectionReportsController,
    CommitmentsController,
    InvoicesController,
    FinanceMeasurementsController,
    LiquidationsController,
    GlosasController,
    PaymentsController,
    FinanceBalancesController,
    FinanceDashboardController,
    FinanceReportsController,
    FinanceFilesController,
    ContractChangesController,
    ContractInstrumentsController,
    ChangeSettingsController,
    PriceAdjustmentsController,
    CostSheetsController,
    PriceRegistrationsController,
    PriceRegistrationStructureController,
    PriceRegistrationSettingsController,
    PriceRegistrationRequestsController,
    PriceRegistrationProceduresController,
    PriceRegistrationDocumentsController,
    PriceRegistrationReportsController,
    ChangeDocumentsController,
    DocumentsController,
    GeneralDocumentsController,
    DocumentProcessingController,
    DocumentRetentionController,
    WorkflowDefinitionsController,
    WorkflowInstancesController,
    MyTasksController,
    ReportCenterController,
    ReportBuilderController,
    GovernanceController,
    DocumentSettingsController,
    AiSettingsController,
    AiDocumentsController,
    AssistantController,
    AnalysisController,
    DraftController,
    AttentionController,
    PortalController,
    PortalAdminController,
    PortalSharingController,
    PortalCommunicationsController,
    PortalNotificationsController,
    PortalWorkController,
    PortalMeasurementsController,
    PortalInvoiceLinkController,
    ContractorRequestsController,
    ObligationsController,
  ],
  providers: [
    PortalIdentityService,
    PortalAccess,
    PortalNotifier,
    // Depois dos guards do Core: resolve a identidade externa só nas rotas @Portal().
    { provide: APP_GUARD, useClass: PortalGuard },
    ContractAccess,
    ContractTimeline,
    ContractsExtensions,
    SupplierRegistryService,
    IdempotencyService,
    PriceRegistrationAccess,
    DocumentAccess,
    DocumentsExtensions,
    WorkflowEngine,
    PncpPublicClient,
    PncpPreparer,
    aiProvidersFactory,
    AiService,
    AssistantService,
    AnalysisService,
    DraftService,
  ],
  exports: [ContractAccess, ContractTimeline, IdempotencyService, AiService],
})
export class ContractsModule {}
