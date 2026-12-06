import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  PR_REQUEST_TRACKS,
  externalAgencyInputSchema,
  externalAgencyUpdateSchema,
  prRuleInputSchema,
  prRuleUpdateSchema,
  prWorkflowStepsUpdateSchema,
  type ExternalAgency,
  type PrRule,
  type PrWorkflowTemplate,
  type PrWriteResult,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { likePattern } from '../shared';
import { PR_CONFIGURE, PR_CREATE, PR_READ, prGuard } from './shared';

const PR_TRACK_LIST = sql.join(
  Object.keys(PR_REQUEST_TRACKS).map((t) => sql`${t}`),
  sql`, `,
);

interface AgencyRow extends Record<string, unknown> {
  id: string;
  name: string;
  cnpj: string;
  sphere: ExternalAgency['sphere'];
  uf: string | null;
  city: string | null;
  ibge_code: string | null;
  unit_code: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  active: boolean;
}

const toAgency = (r: AgencyRow): ExternalAgency => ({
  id: r.id,
  name: r.name,
  cnpj: r.cnpj,
  sphere: r.sphere,
  uf: r.uf,
  city: r.city,
  ibgeCode: r.ibge_code,
  unitCode: r.unit_code,
  email: r.email,
  phone: r.phone,
  notes: r.notes,
  active: r.active,
});

const AGENCY_COLUMNS: Record<string, string> = {
  name: 'name',
  cnpj: 'cnpj',
  sphere: 'sphere',
  uf: 'uf',
  city: 'city',
  ibgeCode: 'ibge_code',
  unitCode: 'unit_code',
  email: 'email',
  phone: 'phone',
  notes: 'notes',
  active: 'active',
};

const RULE_COLUMNS: Record<string, string> = {
  code: 'code',
  name: 'name',
  regulation: 'regulation',
  legalBasis: 'legal_basis',
  validFrom: 'valid_from',
  validTo: 'valid_to',
  perAgencyLimitPct: 'per_agency_limit_pct',
  totalLimitMultiple: 'total_limit_multiple',
  accessionContractDays: 'accession_contract_days',
  renewsQuantitiesOnExtension: 'renews_quantities_on_extension',
  federalBlockedFromSubnational: 'federal_blocked_from_subnational',
  municipalRequiresBidding: 'municipal_requires_bidding',
  additionsConsumeBalance: 'additions_consume_balance',
  exceptions: 'exceptions',
  active: 'active',
};

/**
 * Órgãos externos (gerenciadores, participantes e aderentes de fora do cliente) e configuração das
 * atas: regras de adesão com fundamento e vigência, e fluxos dos procedimentos.
 */
@ApiTags('Atas de registro de preços')
@Controller({ version: '1' })
@RequireModule('contracts.price_registration')
export class PriceRegistrationSettingsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  @Get('external-agencies')
  @RequirePermission(PR_READ)
  agencies(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query('q') q?: string,
    @Query('active') active?: string,
  ): Promise<{ items: ExternalAgency[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const term = likePattern(q?.slice(0, 200));
      // Busca por CNPJ, inclusive o alfanumérico: só letras e dígitos, em maiúsculas.
      const digits = q?.replace(/[^0-9a-zA-Z]/g, '').toUpperCase() ?? '';
      const { rows } = await tx.execute<AgencyRow>(sql`
        select id, name, cnpj, sphere, uf, city, ibge_code, unit_code, email, phone, notes, active
        from contracts.external_agencies
        where true
          ${active === 'true' ? sql`and active` : active === 'false' ? sql`and not active` : sql``}
          ${
            term
              ? sql`and (name ilike ${term} escape '\\' ${
                  digits.length >= 4 ? sql`or cnpj like ${`${digits}%`}` : sql``
                })`
              : sql``
          }
        order by active desc, name
        limit 500`);
      return { items: rows.map(toAgency) };
    });
  }

  @Post('external-agencies')
  @RequirePermission(PR_CREATE)
  createAgency(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(externalAgencyInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const fields = Object.keys(AGENCY_COLUMNS).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      const { rows } = await prGuard(
        tx.execute<{ id: string }>(sql`
          insert into contracts.external_agencies
            (tenant_id, ${sql.join(
              fields.map((k) => sql.raw(AGENCY_COLUMNS[k]!)),
              sql`, `,
            )}, created_by, updated_by)
          values (${tenant.tenantId}, ${sql.join(
            fields.map((k) => sql`${(body as Record<string, unknown>)[k] ?? null}`),
            sql`, `,
          )}, ${tenant.userId}, ${tenant.userId})
          returning id`),
      );
      await this.audit.record(tx, tenant, {
        action: 'external_agency.created',
        entityType: 'external_agency',
        entityId: rows[0]!.id,
        after: body as Record<string, unknown>,
      });
      return { id: rows[0]!.id, warnings: [] };
    });
  }

  @Patch('external-agencies/:id')
  @RequirePermission(PR_CREATE)
  updateAgency(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(externalAgencyUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: before } = await tx.execute<AgencyRow>(sql`
        select id, name, cnpj, sphere, uf, city, ibge_code, unit_code, email, phone, notes, active
        from contracts.external_agencies where id = ${id} for update`);
      if (!before[0]) throw new ProblemException('notFound', 'Órgão externo não encontrado.');
      const fields = Object.keys(AGENCY_COLUMNS).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await prGuard(
          tx.execute(sql`
            update contracts.external_agencies set
              ${sql.join(
                fields.map(
                  (k) =>
                    sql`${sql.raw(AGENCY_COLUMNS[k]!)} = ${(body as Record<string, unknown>)[k] ?? null}`,
                ),
                sql`, `,
              )}, updated_by = ${tenant.userId}
            where id = ${id}`),
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'external_agency.updated',
        entityType: 'external_agency',
        entityId: id,
        before: toAgency(before[0]) as unknown as Record<string, unknown>,
        after: body as Record<string, unknown>,
      });
      return { id, warnings: [] };
    });
  }

  // ---------------------------------------------------------------------------- regras

  @Get('price-registration-rules')
  @RequirePermission(PR_READ)
  rules(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: PrRule[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<Record<string, unknown>>(sql`
        select id, code, name, regulation, legal_basis, valid_from::text as valid_from,
          valid_to::text as valid_to, per_agency_limit_pct::text as per_agency_limit_pct,
          total_limit_multiple::text as total_limit_multiple, accession_contract_days,
          renews_quantities_on_extension, federal_blocked_from_subnational,
          municipal_requires_bidding, additions_consume_balance, exceptions, is_system, active
        from contracts.price_registration_rules
        order by active desc, regulation nulls first, valid_from desc, code`);
      return {
        items: rows.map((r) => ({
          id: r.id as string,
          code: r.code as string,
          name: r.name as string,
          regulation: r.regulation as string | null,
          legalBasis: r.legal_basis as string,
          validFrom: r.valid_from as string,
          validTo: r.valid_to as string | null,
          perAgencyLimitPct: r.per_agency_limit_pct as string | null,
          totalLimitMultiple: r.total_limit_multiple as string | null,
          accessionContractDays: r.accession_contract_days as number | null,
          renewsQuantitiesOnExtension: r.renews_quantities_on_extension as boolean,
          federalBlockedFromSubnational: r.federal_blocked_from_subnational as boolean,
          municipalRequiresBidding: r.municipal_requires_bidding as boolean,
          additionsConsumeBalance: r.additions_consume_balance as boolean,
          exceptions: r.exceptions as string | null,
          isSystem: r.is_system as boolean,
          active: r.active as boolean,
        })),
      };
    });
  }

  @Post('price-registration-rules')
  @RequirePermission(PR_CONFIGURE)
  createRule(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prRuleInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const fields = Object.keys(RULE_COLUMNS).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      const { rows } = await prGuard(
        tx.execute<{ id: string }>(sql`
          insert into contracts.price_registration_rules
            (tenant_id, ${sql.join(
              fields.map((k) => sql.raw(RULE_COLUMNS[k]!)),
              sql`, `,
            )}, created_by, updated_by)
          values (${tenant.tenantId}, ${sql.join(
            fields.map((k) => sql`${(body as Record<string, unknown>)[k] ?? null}`),
            sql`, `,
          )}, ${tenant.userId}, ${tenant.userId})
          returning id`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_registration_rule.created',
        entityType: 'price_registration_rule',
        entityId: rows[0]!.id,
        after: body as Record<string, unknown>,
      });
      return { id: rows[0]!.id, warnings: await this.overlapWarnings(tx, rows[0]!.id) };
    });
  }

  /** Edição com motivo; a regra do sistema não muda de fundamento, só de valores e vigência. */
  @Patch('price-registration-rules/:id')
  @RequirePermission(PR_CONFIGURE)
  updateRule(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prRuleUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: before } = await tx.execute<Record<string, unknown>>(sql`
        select * from contracts.price_registration_rules where id = ${id} for update`);
      if (!before[0]) throw new ProblemException('notFound', 'Regra não encontrada.');
      if (body.validTo && body.validTo < String(before[0].valid_from)) {
        fieldError('validTo', 'o fim da vigência da regra deve ser posterior ao início');
      }
      const fields = Object.keys(RULE_COLUMNS).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await prGuard(
          tx.execute(sql`
            update contracts.price_registration_rules set
              ${sql.join(
                fields.map(
                  (k) =>
                    sql`${sql.raw(RULE_COLUMNS[k]!)} = ${(body as Record<string, unknown>)[k] ?? null}`,
                ),
                sql`, `,
              )}, updated_by = ${tenant.userId}
            where id = ${id}`),
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'price_registration_rule.updated',
        entityType: 'price_registration_rule',
        entityId: id,
        before: before[0],
        after: body as Record<string, unknown>,
        reason: body.reason,
      });
      return { id, warnings: await this.overlapWarnings(tx, id) };
    });
  }

  // ---------------------------------------------------------------------------- fluxos

  @Get('price-registration-workflows')
  @RequirePermission(PR_READ)
  workflows(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: PrWorkflowTemplate[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        track: PrWorkflowTemplate['track'];
        name: string;
        is_default: boolean;
        active: boolean;
        steps: PrWorkflowTemplate['steps'] | null;
      }>(sql`
        select w.id, w.track, w.name, w.is_default, w.active,
          (select json_agg(json_build_object('position', st.position, 'stepCode', st.step_code,
             'roleCode', st.role_code, 'dueDays', st.due_days, 'required', st.required)
             order by st.position)
           from contracts.change_workflow_steps st where st.template_id = w.id) as steps
        from contracts.change_workflow_templates w
        where w.track in (${PR_TRACK_LIST})
        order by w.track, w.is_default desc, w.name`);
      return {
        items: rows.map((r) => ({
          id: r.id,
          track: r.track,
          name: r.name,
          isDefault: r.is_default,
          active: r.active,
          steps: r.steps ?? [],
        })),
      };
    });
  }

  /** Troca as etapas do fluxo; etapa em uso por procedimento aberto não sai. */
  @Put('price-registration-workflows/:id/steps')
  @RequirePermission(PR_CONFIGURE)
  updateSteps(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(prWorkflowStepsUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: tpl } = await tx.execute<{ id: string }>(sql`
        select id from contracts.change_workflow_templates
        where id = ${id} and track in (${PR_TRACK_LIST}) for update`);
      if (!tpl[0]) throw new ProblemException('notFound', 'Fluxo não encontrado.');
      const codes = body.steps.map((s) => s.stepCode);
      if (codes[0] !== 'registro') fieldError('steps', 'o fluxo começa pelo registro do pedido');
      if (!codes.includes('decisao'))
        fieldError('steps', 'o fluxo precisa da decisão da autoridade');
      if (new Set(codes).size !== codes.length) fieldError('steps', 'etapa repetida no fluxo');
      const roles = [...new Set(body.steps.map((s) => s.roleCode).filter((r): r is string => !!r))];
      if (roles.length > 0) {
        const { rows } = await tx.execute<{ code: string }>(sql`
          select code from core.roles where code = any(string_to_array(${roles.join(',')}, ','))`);
        const known = new Set(rows.map((r) => r.code));
        const unknown = roles.filter((r) => !known.has(r));
        if (unknown.length > 0) fieldError('steps', `perfil inexistente: ${unknown.join(', ')}`);
      }
      const { rows: inUse } = await tx.execute<{ current_step: string }>(sql`
        select distinct current_step from contracts.price_registration_requests
        where workflow_template_id = ${id} and current_step is not null
          and status in ('rascunho', 'em_instrucao', 'aguardando_gerenciador', 'aguardando_fornecedor', 'aguardando_decisao')`);
      const blocked = inUse.filter((r) => !codes.includes(r.current_step as never));
      if (blocked.length > 0) {
        throw new ProblemException(
          'invalidState',
          `Há procedimentos abertos na etapa ${blocked.map((b) => b.current_step).join(', ')}: mantenha a etapa no fluxo.`,
        );
      }
      const { rows: before } = await tx.execute(sql`
        select position, step_code, role_code, due_days, required
        from contracts.change_workflow_steps where template_id = ${id} order by position`);
      await tx.execute(sql`delete from contracts.change_workflow_steps where template_id = ${id}`);
      for (const [i, s] of body.steps.entries()) {
        await prGuard(
          tx.execute(sql`
            insert into contracts.change_workflow_steps
              (tenant_id, template_id, position, step_code, role_code, due_days, required)
            values (${tenant.tenantId}, ${id}, ${i + 1}, ${s.stepCode}, ${s.roleCode ?? null},
              ${s.dueDays ?? null}, ${s.required})`),
        );
      }
      await tx.execute(sql`
        update contracts.change_workflow_templates set updated_by = ${tenant.userId} where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'price_registration_workflow.steps_updated',
        entityType: 'change_workflow_template',
        entityId: id,
        before: { steps: before },
        after: { steps: body.steps },
        reason: body.reason,
      });
      return { id };
    });
  }

  /** Aviso quando duas regras ativas do mesmo regulamento valem ao mesmo tempo. */
  private async overlapWarnings(tx: Transaction, id: string): Promise<string[]> {
    const { rows } = await tx.execute<{ code: string }>(sql`
      select o.code from contracts.price_registration_rules r
      join contracts.price_registration_rules o
        on o.id <> r.id and o.active and r.active
        and o.regulation is not distinct from r.regulation
        and daterange(o.valid_from, o.valid_to, '[]') && daterange(r.valid_from, r.valid_to, '[]')
      where r.id = ${id}`);
    return rows.length > 0
      ? [
          `Outra regra ativa do mesmo regulamento vale no mesmo período (${rows.map((r) => r.code).join(', ')}): a mais recente prevalece no cálculo.`,
        ]
      : [];
  }
}
