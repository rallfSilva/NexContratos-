import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Put } from '@nestjs/common';
import {
  CHANGE_TRACKS,
  WORKFLOW_STEPS,
  changeLimitRuleUpdateSchema,
  changeTypeUpdateSchema,
  workflowStepsUpdateSchema,
  type ChangeLimitRule,
  type ChangeTrack,
  type LimitScope,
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
import { CHANGE_CONFIGURE, CHANGE_READ } from './shared';

interface TypeRow extends Record<string, unknown> {
  id: string;
  track: ChangeTrack;
  name: string;
  default_instrument: string;
  legal_basis_hint: string | null;
  active: boolean;
}

interface LimitRow extends Record<string, unknown> {
  id: string;
  legal_regime: string;
  scope: LimitScope;
  additions_pct: string;
  suppressions_pct: string;
  legal_basis: string | null;
}

const toLimit = (r: LimitRow): ChangeLimitRule => ({
  id: r.id,
  legalRegime: r.legal_regime,
  scope: r.scope,
  additionsPct: r.additions_pct,
  suppressionsPct: r.suppressions_pct,
  legalBasis: r.legal_basis,
});

/**
 * Configurações editáveis das alterações (pendência da fase 07): tipos, limites de acréscimo e
 * supressão e etapas dos fluxos. Toda mudança exige motivo e fica na auditoria com o antes e o
 * depois. Pedidos já abertos seguem com a etapa em que estão.
 */
@ApiTags('Alterações contratuais')
@Controller({ version: '1' })
@RequireModule('contracts.amendments')
export class ChangeSettingsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  @Patch('contract-change-types/:id')
  @RequirePermission(CHANGE_CONFIGURE)
  updateType(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(changeTypeUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<TypeRow>(sql`
        select id, track, name, default_instrument, legal_basis_hint, active
        from contracts.contract_change_types where id = ${id} for update`);
      const before = rows[0];
      if (!before) throw new ProblemException('notFound', 'Tipo de alteração não encontrado.');
      if (body.active === false && before.active) {
        const { rows: others } = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from contracts.contract_change_types
          where track = ${before.track} and active and id <> ${id}`);
        if (others[0]!.n === 0) {
          fieldError(
            'active',
            'é o único tipo ativo da trilha: ative outro antes de desativar este',
          );
        }
      }
      const after = {
        name: body.name ?? before.name,
        defaultInstrument: body.defaultInstrument ?? before.default_instrument,
        legalBasis: body.legalBasis === undefined ? before.legal_basis_hint : body.legalBasis,
        active: body.active ?? before.active,
      };
      await tx.execute(sql`
        update contracts.contract_change_types
        set name = ${after.name}, default_instrument = ${after.defaultInstrument},
          legal_basis_hint = ${after.legalBasis}, active = ${after.active},
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'change_type.updated',
        entityType: 'contract_change_type',
        entityId: id,
        before: {
          name: before.name,
          defaultInstrument: before.default_instrument,
          legalBasis: before.legal_basis_hint,
          active: before.active,
        },
        after,
        reason: body.reason,
      });
      return { id };
    });
  }

  @Get('change-limit-rules')
  @RequirePermission(CHANGE_READ)
  limits(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: ChangeLimitRule[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<LimitRow>(sql`
        select id, legal_regime, scope, additions_pct::text as additions_pct,
          suppressions_pct::text as suppressions_pct, legal_basis
        from contracts.change_limit_rules order by legal_regime, scope`);
      return { items: rows.map(toLimit) };
    });
  }

  @Patch('change-limit-rules/:id')
  @RequirePermission(CHANGE_CONFIGURE)
  updateLimit(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ChangeLimitRule> {
    const body = parseBody(changeLimitRuleUpdateSchema, raw);
    if (Number(body.additionsPct) > 100) fieldError('additionsPct', 'no máximo 100%');
    if (Number(body.suppressionsPct) > 100) fieldError('suppressionsPct', 'no máximo 100%');
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<LimitRow>(sql`
        select id, legal_regime, scope, additions_pct::text as additions_pct,
          suppressions_pct::text as suppressions_pct, legal_basis
        from contracts.change_limit_rules where id = ${id} for update`);
      const before = rows[0];
      if (!before) throw new ProblemException('notFound', 'Limite não encontrado.');
      const legalBasis = body.legalBasis === undefined ? before.legal_basis : body.legalBasis;
      const { rows: updated } = await tx.execute<LimitRow>(sql`
        update contracts.change_limit_rules
        set additions_pct = ${body.additionsPct}, suppressions_pct = ${body.suppressionsPct},
          legal_basis = ${legalBasis}, updated_by = ${tenant.userId}
        where id = ${id}
        returning id, legal_regime, scope, additions_pct::text as additions_pct,
          suppressions_pct::text as suppressions_pct, legal_basis`);
      const after = toLimit(updated[0]!);
      await this.audit.record(tx, tenant, {
        action: 'change_limit_rule.updated',
        entityType: 'change_limit_rule',
        entityId: id,
        before: toLimit(before),
        after,
        reason: body.reason,
      });
      return after;
    });
  }

  @Put('change-workflows/:id/steps')
  @RequirePermission(CHANGE_CONFIGURE)
  updateSteps(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(workflowStepsUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: tpl } = await tx.execute<{ id: string }>(sql`
        select id from contracts.change_workflow_templates
        where id = ${id} and track in (${sql.join(
          Object.keys(CHANGE_TRACKS).map((t) => sql`${t}`),
          sql`, `,
        )})
        for update`);
      if (!tpl[0]) throw new ProblemException('notFound', 'Fluxo não encontrado.');
      await this.assertRoles(
        tx,
        body.steps.map((s) => s.roleCode ?? null),
      );
      const { rows: before } = await tx.execute<{
        position: number;
        step_code: string;
        role_code: string | null;
        due_days: number | null;
        required: boolean;
      }>(sql`
        select position, step_code, role_code, due_days, required
        from contracts.change_workflow_steps where template_id = ${id} order by position`);
      const kept = new Set(body.steps.map((s) => s.stepCode as string));
      const { rows: inUse } = await tx.execute<{ current_step: string; n: number }>(sql`
        select current_step, count(*)::int as n from contracts.contract_changes
        where workflow_template_id = ${id} and current_step is not null
          and status in ('solicitada', 'em_instrucao', 'aguardando_documentos', 'aguardando_decisao',
            'deferida', 'deferida_parcialmente', 'em_formalizacao')
        group by current_step`);
      const blocked = inUse.filter((r) => !kept.has(r.current_step));
      if (blocked.length > 0) {
        fieldError(
          'steps',
          `há pedidos abertos na etapa "${WORKFLOW_STEPS[blocked[0]!.current_step as keyof typeof WORKFLOW_STEPS]}": conclua-os antes de retirá-la do fluxo`,
        );
      }
      await tx.execute(sql`delete from contracts.change_workflow_steps where template_id = ${id}`);
      for (const [i, s] of body.steps.entries()) {
        await tx.execute(sql`
          insert into contracts.change_workflow_steps
            (tenant_id, template_id, position, step_code, role_code, due_days, required,
             created_by, updated_by)
          values (${tenant.tenantId}, ${id}, ${i + 1}, ${s.stepCode}, ${s.roleCode ?? null},
            ${s.dueDays ?? null}, ${s.required}, ${tenant.userId}, ${tenant.userId})`);
      }
      await tx.execute(sql`
        update contracts.change_workflow_templates set updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'change_workflow.steps_updated',
        entityType: 'change_workflow_template',
        entityId: id,
        before: {
          steps: before.map((s) => ({
            stepCode: s.step_code,
            roleCode: s.role_code,
            dueDays: s.due_days,
            required: s.required,
          })),
        },
        after: { steps: body.steps },
        reason: body.reason,
      });
      return { id };
    });
  }

  private async assertRoles(tx: Transaction, codes: (string | null)[]) {
    const wanted = [...new Set(codes.filter((c): c is string => !!c))];
    if (wanted.length === 0) return;
    const { rows } = await tx.execute<{ code: string }>(sql`
      select code from core.roles
      where archived_at is null and code in (${sql.join(
        wanted.map((c) => sql`${c}`),
        sql`, `,
      )})`);
    const found = new Set(rows.map((r) => r.code));
    const missing = wanted.find((c) => !found.has(c));
    if (missing) fieldError('steps', `perfil "${missing}" não encontrado`);
  }
}
