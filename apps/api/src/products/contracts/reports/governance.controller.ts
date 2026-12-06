import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CENTER_REPORT_KINDS,
  DOCUMENT_REVIEW_STATUSES,
  DOCUMENT_SOURCES,
  DOCUMENT_VALIDITY,
  WORKFLOW_TASK_STATUSES,
} from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import {
  CHANGE_REPORT_KINDS,
  FINANCE_REPORT_KINDS,
  type GovernanceDashboard,
  PR_REPORT_KINDS,
  governanceDashboard,
} from '@nexmind/database/reports';
import { RequirePermission } from '../../../common/policy/access-policy.decorators';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { REPORT_READ, sqlRunner } from './report-center.controller';

const REPORT_KIND_LABELS: Record<string, string> = {
  ...CENTER_REPORT_KINDS,
  ...FINANCE_REPORT_KINDS,
  ...CHANGE_REPORT_KINDS,
  ...PR_REPORT_KINDS,
  inspecao: 'Relatório de inspeção',
  ocorrencia: 'Relatório de ocorrência',
  providencias: 'Providências',
  fotografico: 'Relatório fotográfico',
  consolidado: 'Relatório consolidado da fiscalização',
  minuta_documento: 'Minuta de documento',
  minuta_ia: 'Minuta com apoio de IA',
};

/**
 * Dashboard de governança (fase 10, §12): documentos, tarefas, tempos de tramitação, processos
 * parados, pendências por unidade e emissões, todos com o alcance de quem vê.
 */
@ApiTags('Relatórios')
@Controller({ version: '1' })
export class GovernanceController {
  constructor(private readonly tenantDb: TenantDb) {}

  @Get('governance/dashboard')
  @RequirePermission(REPORT_READ)
  dashboard(@CurrentTenant() tenant: TenantRequestContext): Promise<GovernanceDashboard> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ code: string; ok: boolean }>(sql`
        select m.code, core.module_enabled(m.code) as ok
        from unnest(array['contracts.documents', 'contracts.workflows']) as m(code)`);
      return governanceDashboard(sqlRunner(tx), tenant.membershipId, tenant.userId, {
        modules: new Set(rows.filter((r) => r.ok).map((r) => r.code)),
        labels: {
          sources: DOCUMENT_SOURCES,
          review: DOCUMENT_REVIEW_STATUSES,
          validity: DOCUMENT_VALIDITY,
          taskStatus: WORKFLOW_TASK_STATUSES,
          reportKinds: REPORT_KIND_LABELS,
        },
      });
    });
  }
}
