import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  CHANGE_AWAITING_FORMALIZATION,
  CHANGE_TRACKS,
  CHANGE_OPEN_STATUSES,
  CHANGE_STATUSES,
  OPINION_STEP,
  WORKFLOW_STEPS,
  changeActionSchema,
  changeCreateSchema,
  changeListQuerySchema,
  changeUpdateSchema,
  type ChangeAction,
  type ChangeActionInput,
  type ChangeDetail,
  type ChangeLine,
  type ChangeLineInput,
  type ChangeListResult,
  type ChangeOverview,
  type ChangeStatus,
  type ChangeStepRecord,
  type ChangeSummary,
  type ChangeTrack,
  type ChangeType,
  type ChangeWorkflowProgress,
  type ChangeWriteResult,
  type WorkflowStep,
  type WorkflowTemplate,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { SegregationOfDutiesService } from '../../../core/access/sod.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess, type LockedContract } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { brl } from '../finance/shared';
import { iso, recordHistory, todayLocal } from '../inspection/record-history';
import { likePattern } from '../shared';
import {
  CHANGE_DECIDE,
  CHANGE_READ,
  CHANGE_REQUEST,
  CHANGE_REVIEW,
  TRACK_PERMISSION,
  addDays,
  changeGuard,
  preclusionWarning,
} from './shared';

export interface ChangeRow extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  status: ChangeStatus;
  track: ChangeTrack;
  change_type_id: string;
  type_code: string;
  type_name: string;
  contract_id: string;
  contract_number: string;
  contract_status: LockedContract['status'];
  supplier_name: string;
  organization_name: string;
  description: string;
  requested_on: string;
  planned_instrument: ChangeSummary['plannedInstrument'];
  current_step: WorkflowStep | null;
  step_due_on: string | null;
  overdue: boolean;
  requested_amount: string | null;
  approved_amount: string | null;
  decision: ChangeSummary['decision'];
  instrument_id: string | null;
  workflow_template_id: string | null;
  created_at: Date;
  created_by: string | null;
}

export const CHANGE_SELECT = sql`
  select ch.id, ch.number, ch.year, ch.status, ch.track, ch.change_type_id,
    t.code as type_code, t.name as type_name, ch.contract_id, c.number as contract_number,
    c.status as contract_status, s.name as supplier_name, o.name as organization_name,
    ch.description, ch.requested_on::text as requested_on, ch.planned_instrument,
    ch.current_step, ch.step_due_on::text as step_due_on,
    (ch.step_due_on is not null and ch.step_due_on < (now() at time zone 'America/Sao_Paulo')::date
      and ch.status in ('solicitada', 'em_instrucao', 'aguardando_documentos', 'aguardando_decisao'))
      as overdue,
    ch.requested_amount::text as requested_amount, ch.approved_amount::text as approved_amount,
    ch.decision, ch.instrument_id, ch.workflow_template_id, ch.created_at, ch.created_by
  from contracts.contract_changes ch
  join contracts.contracts c on c.tenant_id = ch.tenant_id and c.id = ch.contract_id
  join contracts.contract_change_types t on t.tenant_id = ch.tenant_id and t.id = ch.change_type_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  join core.organizations o on o.tenant_id = c.tenant_id and o.id = c.organization_id`;

export const toChangeSummary = (r: ChangeRow): ChangeSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  status: r.status,
  track: r.track,
  type: { id: r.change_type_id, code: r.type_code, name: r.type_name },
  contract: {
    id: r.contract_id,
    number: r.contract_number,
    supplierName: r.supplier_name,
    organizationName: r.organization_name,
  },
  description: r.description,
  requestedOn: r.requested_on,
  plannedInstrument: r.planned_instrument,
  currentStep: r.current_step,
  stepDueOn: r.step_due_on,
  overdue: r.overdue,
  requestedAmount: r.requested_amount,
  approvedAmount: r.approved_amount,
  decision: r.decision,
  instrumentId: r.instrument_id,
  createdAt: iso(r.created_at)!,
});

const OPEN = CHANGE_OPEN_STATUSES;
const statusList = (list: ChangeStatus[]) =>
  sql`(${sql.join(
    list.map((v) => sql`${v}`),
    sql`, `,
  )})`;

/** Colunas de cada linha (alteração identificada), na ordem do insert. */
const LINE_COLUMNS: [keyof ChangeLineInput, string][] = [
  ['nature', 'nature'],
  ['direction', 'direction'],
  ['contractItemId', 'contract_item_id'],
  ['newItemDescription', 'new_item_description'],
  ['newItemUnit', 'new_item_unit'],
  ['quantityDelta', 'quantity_delta'],
  ['unitPriceAfter', 'unit_price_after'],
  ['referenceUnitPrice', 'reference_unit_price'],
  ['originalDiscountPct', 'original_discount_pct'],
  ['termEndsAfter', 'term_ends_after'],
  ['clauseReference', 'clause_reference'],
  ['textBefore', 'text_before'],
  ['textAfter', 'text_after'],
  ['description', 'description'],
  ['effectsOn', 'effects_on'],
  ['requestedAmount', 'requested_amount'],
  ['cadastralField', 'cadastral_field'],
  ['commitmentId', 'commitment_id'],
];

/** Campos editáveis do procedimento enquanto aberto. */
const CHANGE_COLUMNS: Record<string, string> = {
  origin: 'origin',
  initiative: 'initiative',
  legalBasis: 'legal_basis',
  description: 'description',
  justification: 'justification',
  facts: 'facts',
  eventsStartOn: 'events_start_on',
  eventsEndOn: 'events_end_on',
  requestedOn: 'requested_on',
  orgUnitId: 'org_unit_id',
  plannedInstrument: 'planned_instrument',
  instrumentChoiceReason: 'instrument_choice_reason',
  limitScope: 'limit_scope',
  requestedAmount: 'requested_amount',
};

/**
 * Central de alterações contratuais (fase 07, entrega 2): pedido com as alterações identificadas,
 * tramitação pelo fluxo da trilha (encaminhamentos, devoluções, pendências, manifestações) e
 * decisão da autoridade competente, sem aprovação automática. Quem registrou o pedido não o
 * decide (segregação `change_request_vs_decide`).
 */
@ApiTags('Alterações contratuais')
@Controller({ version: '1' })
@RequireModule('contracts.amendments')
export class ContractChangesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  @Get('contract-change-types')
  @RequirePermission(CHANGE_READ)
  types(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: ChangeType[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        code: string;
        name: string;
        track: ChangeTrack;
        default_instrument: ChangeType['defaultInstrument'];
        legal_basis: string | null;
        legal_regimes: string[] | null;
        is_system: boolean;
        active: boolean;
      }>(sql`
        select id, code, name, track, default_instrument, legal_basis_hint as legal_basis, legal_regimes, is_system,
          active
        from contracts.contract_change_types
        order by active desc, name`);
      return {
        items: rows.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          track: r.track,
          defaultInstrument: r.default_instrument,
          legalBasis: r.legal_basis,
          legalRegimes: r.legal_regimes,
          isSystem: r.is_system,
          active: r.active,
        })),
      };
    });
  }

  @Get('change-workflows')
  @RequirePermission(CHANGE_READ)
  workflows(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: WorkflowTemplate[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        track: ChangeTrack;
        name: string;
        is_default: boolean;
        active: boolean;
        steps: WorkflowTemplate['steps'] | null;
      }>(sql`
        select w.id, w.track, w.name, w.is_default, w.active,
          (select json_agg(json_build_object('position', st.position, 'stepCode', st.step_code,
             'roleCode', st.role_code, 'dueDays', st.due_days, 'required', st.required)
             order by st.position)
           from contracts.change_workflow_steps st where st.template_id = w.id) as steps
        from contracts.change_workflow_templates w
        -- Os fluxos dos procedimentos das atas (fase 08) ficam na configuração das atas.
        where w.track in (${sql.join(
          Object.keys(CHANGE_TRACKS).map((t) => sql`${t}`),
          sql`, `,
        )})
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

  @Get('contract-changes')
  @RequirePermission(CHANGE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<ChangeListResult> {
    const q = parseQuery(changeListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where = await this.filters(tx, tenant, q);
      const { rows } = await tx.execute<ChangeRow & { total: number }>(sql`
        select x.*, count(*) over ()::int as total from (${CHANGE_SELECT} where ${where}) x
        order by x.year desc, x.number desc
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      let total = rows[0]?.total ?? 0;
      if (rows.length === 0 && q.page > 1) {
        const { rows: c } = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from (${CHANGE_SELECT} where ${where}) x`);
        total = c[0]!.n;
      }
      return { items: rows.map(toChangeSummary), total, page: q.page, pageSize: q.pageSize };
    });
  }

  @Get('contract-changes/overview')
  @RequirePermission(CHANGE_READ)
  overview(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<ChangeOverview> {
    const q = parseQuery(changeListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const today = await todayLocal(tx);
      const year = q.year ?? Number(today.slice(0, 4));
      const where = await this.filters(tx, tenant, { ...q, group: undefined, status: undefined });
      const { rows } = await tx.execute<{
        track: ChangeTrack;
        open: number;
        total: number;
        awaiting_decision: number;
        awaiting_formalization: number;
        overdue: number;
        formalized_in_year: number;
      }>(sql`
        select x.track,
          count(*) filter (where x.status in ${statusList(OPEN)})::int as open,
          count(*)::int as total,
          count(*) filter (where x.status = 'aguardando_decisao')::int as awaiting_decision,
          count(*) filter (where x.status in ${statusList(CHANGE_AWAITING_FORMALIZATION)})::int
            as awaiting_formalization,
          count(*) filter (where x.overdue)::int as overdue,
          count(*) filter (where x.status in ('formalizada', 'encerrada') and x.instrument_id is not null
            and x.year = ${year})::int as formalized_in_year
        from (${CHANGE_SELECT} where ${where}) x
        group by x.track
        order by x.track`);
      const sum = (k: keyof (typeof rows)[number]) =>
        rows.reduce((acc, r) => acc + Number(r[k]), 0);

      const perms = await this.access.permissions(tx, tenant);
      let financialImpact: ChangeOverview['financialImpact'] = null;
      if (perms.has('contracts:contract:value_read')) {
        const v = await this.access.visibility(tx, tenant);
        const contractWhere: SQL[] = [sql`c.deleted_at is null`, v.where];
        if (q.contractId) contractWhere.push(sql`c.id = ${q.contractId}`);
        if (q.organizationId) contractWhere.push(sql`c.organization_id = ${q.organizationId}`);
        if (q.supplierId) contractWhere.push(sql`c.supplier_id = ${q.supplierId}`);
        const { rows: f } = await tx.execute<Record<string, string>>(sql`
          with e as (
            select e.amount, coalesce(r.kind, e.kind) as k
            from contracts.contract_value_entries e
            join contracts.contracts c on c.tenant_id = e.tenant_id and c.id = e.contract_id
            left join contracts.contract_value_entries r
              on r.tenant_id = e.tenant_id and r.id = e.reverses_entry_id
            left join contracts.contract_value_entries src
              on src.tenant_id = e.tenant_id and src.id = e.reverses_entry_id
            where ${sql.join(contractWhere, sql` and `)}
              and coalesce(src.source_type, e.source_type) = 'contract_instrument'
              and extract(year from e.effective_on) = ${year})
          select
            coalesce(sum(amount) filter (where k = 'acrescimo'), 0)::numeric(18, 2)::text as additions,
            coalesce(sum(amount) filter (where k = 'supressao'), 0)::numeric(18, 2)::text as suppressions,
            coalesce(sum(amount) filter (where k = 'reajuste'), 0)::numeric(18, 2)::text as readjustments,
            coalesce(sum(amount) filter (where k = 'repactuacao'), 0)::numeric(18, 2)::text as repactuations,
            coalesce(sum(amount) filter (where k in ('revisao', 'outro')), 0)::numeric(18, 2)::text as revisions,
            coalesce(sum(amount), 0)::numeric(18, 2)::text as net
          from e`);
        const r = f[0]!;
        financialImpact = {
          additions: r.additions!,
          suppressions: r.suppressions!,
          readjustments: r.readjustments!,
          repactuations: r.repactuations!,
          revisions: r.revisions!,
          net: r.net!,
        };
      }
      return {
        open: sum('open'),
        awaitingDecision: sum('awaiting_decision'),
        awaitingFormalization: sum('awaiting_formalization'),
        overdue: sum('overdue'),
        formalizedInYear: sum('formalized_in_year'),
        byTrack: rows.map((r) => ({ track: r.track, open: r.open, total: r.total })),
        financialImpact,
        year,
      };
    });
  }

  @Get('contract-changes/:id')
  @RequirePermission(CHANGE_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ChangeDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  @Post('contracts/:id/changes')
  @RequirePermission(CHANGE_REQUEST)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<ChangeWriteResult> {
    const body = parseBody(changeCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.lockTo(tx, tenant, contractId, CHANGE_REQUEST);
      if (!['active', 'suspended'].includes(contract.status)) {
        throw new ProblemException(
          'invalidState',
          'Só contrato vigente ou suspenso recebe pedido de alteração.',
        );
      }
      const { rows: types } = await tx.execute<{
        track: ChangeTrack;
        default_instrument: string;
        name: string;
        legal_basis: string | null;
      }>(sql`
        select track, default_instrument, name, legal_basis_hint as legal_basis from contracts.contract_change_types
        where id = ${body.changeTypeId} and active`);
      const type = types[0];
      if (!type) fieldError('changeTypeId', 'tipo de alteração inexistente ou inativo');
      if (type.track === 'reequilibrio') {
        // art. 124, II, d: o fato imprevisível ou de consequências incalculáveis e o período
        if (!body.facts) fieldError('facts', 'descreva os fatos que causaram o desequilíbrio');
        if (!body.eventsStartOn) fieldError('eventsStartOn', 'informe quando os fatos começaram');
      }
      await this.assertLines(tx, contractId, body.lines);
      const { rows: flows } = await tx.execute<{ id: string }>(sql`
        select id from contracts.change_workflow_templates
        where track = ${type.track} and is_default and active`);
      const workflowId = flows[0]?.id ?? null;
      const firstStep = workflowId ? await this.templateSteps(tx, workflowId) : [];

      const { rows } = await changeGuard(
        tx.execute<{ id: string; number: number; year: number }>(sql`
          insert into contracts.contract_changes
            (tenant_id, contract_id, change_type_id, track, origin, initiative, legal_basis,
             description, justification, facts, events_start_on, events_end_on, requested_on,
             org_unit_id, planned_instrument, instrument_choice_reason, limit_scope,
             requested_amount, workflow_template_id, current_step, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.changeTypeId}, ${type.track},
            ${body.origin ?? null}, ${body.initiative ?? 'administracao'},
            ${body.legalBasis ?? type.legal_basis}, ${body.description}, ${body.justification},
            ${body.facts ?? null}, ${body.eventsStartOn ?? null}, ${body.eventsEndOn ?? null},
            ${body.requestedOn}, ${body.orgUnitId ?? null},
            ${body.plannedInstrument ?? type.default_instrument},
            ${body.instrumentChoiceReason ?? null}, ${body.limitScope ?? 'padrao'},
            ${body.requestedAmount ?? null}, ${workflowId}, ${firstStep[0]?.stepCode ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id, number, year`),
      );
      const ch = rows[0]!;
      await this.insertLines(tx, tenant, contractId, ch.id, body.lines);
      await this.step(tx, tenant, contractId, ch.id, {
        action: 'situacao',
        stepCode: firstStep[0]?.stepCode ?? 'registro',
        toStatus: 'solicitada',
        text: `Pedido registrado: ${type.name}`,
      });
      await this.audit.record(tx, tenant, {
        action: 'contract_change.requested',
        entityType: 'contract_change',
        entityId: ch.id,
        after: { contractId, ...body },
      });
      await this.timeline.record(
        tx,
        tenant,
        contractId,
        'change_requested',
        `Pedido de alteração ${ch.number}/${ch.year} registrado (${type.name})`,
        { changeId: ch.id },
      );
      const warnings: string[] = [];
      if (type.track === 'reequilibrio' && body.eventsStartOn) {
        const w = await preclusionWarning(tx, contractId, body.eventsStartOn, body.requestedOn);
        if (w) warnings.push(w);
      }
      return { id: ch.id, warnings };
    });
  }

  /** Edição do pedido aberto. `lines`, quando enviado, substitui todas as alterações. */
  @Patch('contract-changes/:id')
  @RequirePermission(CHANGE_READ)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ChangeWriteResult> {
    const body = parseBody(changeUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadVisible(tx, tenant, id);
      const permission = await this.editPermission(tx, tenant, before);
      await this.lockTo(tx, tenant, before.contract_id, permission);
      const current = await this.lockChange(tx, tenant, id);
      if (!OPEN.includes(current.status)) {
        throw new ProblemException(
          'invalidState',
          `O pedido está "${CHANGE_STATUSES[current.status]}": depois da decisão ele não muda.`,
        );
      }
      const fields = Object.keys(CHANGE_COLUMNS).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await changeGuard(
          tx.execute(sql`
            update contracts.contract_changes set
              ${sql.join(
                fields.map(
                  (k) =>
                    sql`${sql.raw(CHANGE_COLUMNS[k]!)} = ${(body as Record<string, unknown>)[k] ?? null}`,
                ),
                sql`, `,
              )},
              updated_by = ${tenant.userId}
            where id = ${id}`),
        );
      }
      if (body.lines) {
        await this.assertLines(tx, current.contract_id, body.lines);
        await changeGuard(
          tx.execute(sql`delete from contracts.contract_change_lines where change_id = ${id}`),
        );
        await this.insertLines(tx, tenant, current.contract_id, id, body.lines);
      }
      await this.audit.record(tx, tenant, {
        action: 'contract_change.updated',
        entityType: 'contract_change',
        entityId: id,
        after: body as Record<string, unknown>,
      });
      return { id, warnings: [] };
    });
  }

  @Post('contract-changes/:id/actions')
  @RequirePermission(CHANGE_READ)
  act(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ChangeWriteResult> {
    const body = parseBody(changeActionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadVisible(tx, tenant, id);
      const permission = await this.actionPermission(tx, tenant, before, body.action);
      await this.lockTo(tx, tenant, before.contract_id, permission);
      const ch = await this.lockChange(tx, tenant, id);
      const steps = ch.workflow_template_id
        ? await this.templateSteps(tx, ch.workflow_template_id)
        : [];
      const ref = `Pedido de alteração ${ch.number}/${ch.year}`;
      const today = await todayLocal(tx);
      const warnings: string[] = [];

      const requireStatus = (allowed: ChangeStatus[]) => {
        if (!allowed.includes(ch.status)) {
          throw new ProblemException(
            'invalidState',
            `${ref} está "${CHANGE_STATUSES[ch.status]}" e não aceita este ato.`,
          );
        }
      };
      const setChange = (set: SQL) =>
        changeGuard(
          tx.execute(sql`
            update contracts.contract_changes set ${set}, updated_by = ${tenant.userId}
            where id = ${id}`),
        );

      switch (body.action) {
        case 'instruir': {
          requireStatus(['solicitada', 'aguardando_documentos', 'aguardando_decisao']);
          await setChange(sql`status = 'em_instrucao'`);
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'despacho',
            stepCode: ch.current_step,
            fromStatus: ch.status,
            toStatus: 'em_instrucao',
            text: body.text,
          });
          break;
        }
        case 'encaminhar': {
          requireStatus(OPEN);
          const target = this.findStep(steps, body.stepCode);
          if (
            [
              'decisao',
              'formalizacao',
              'assinatura',
              'publicacao',
              'atualizacao_contrato',
              'encerramento',
            ].includes(body.stepCode)
          ) {
            fieldError(
              'stepCode',
              'use "Enviar para decisão"; as etapas seguintes vêm da formalização',
            );
          }
          const currentPos = this.positionOf(steps, ch.current_step);
          if (target.position <= currentPos) {
            fieldError('stepCode', 'para voltar a uma etapa anterior, use "Devolver"');
          }
          await this.assertRequiredVisited(tx, id, steps, target.position, currentPos);
          if (body.assignedMembershipId) {
            const { rows } = await tx.execute(sql`
              select 1 from core.memberships
              where id = ${body.assignedMembershipId} and status = 'active'`);
            if (!rows[0]) fieldError('assignedMembershipId', 'servidor sem vínculo ativo no órgão');
          }
          const dueOn = body.dueOn ?? (target.dueDays ? addDays(today, target.dueDays) : null);
          const status: ChangeStatus = ch.status === 'em_instrucao' ? ch.status : 'em_instrucao';
          await setChange(sql`status = ${status}, current_step = ${body.stepCode},
            step_due_on = ${dueOn}`);
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'encaminhamento',
            stepCode: body.stepCode,
            fromStatus: ch.status,
            toStatus: status,
            assignedRoleCode: target.roleCode,
            assignedMembershipId: body.assignedMembershipId ?? null,
            dueOn,
            text: body.text,
          });
          await this.timeline.record(
            tx,
            tenant,
            ch.contract_id,
            'change_forwarded',
            `${ref} encaminhado para ${WORKFLOW_STEPS[body.stepCode].toLowerCase()}`,
            { changeId: id },
          );
          break;
        }
        case 'devolver': {
          requireStatus(OPEN);
          const target = this.findStep(steps, body.stepCode);
          if (target.position >= this.positionOf(steps, ch.current_step)) {
            fieldError('stepCode', 'a devolução é para uma etapa anterior à atual');
          }
          const dueOn = target.dueDays ? addDays(today, target.dueDays) : null;
          await setChange(sql`status = 'em_instrucao', current_step = ${body.stepCode},
            step_due_on = ${dueOn}`);
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'devolucao',
            stepCode: body.stepCode,
            fromStatus: ch.status,
            toStatus: 'em_instrucao',
            assignedRoleCode: target.roleCode,
            dueOn,
            text: body.text,
          });
          await this.timeline.record(
            tx,
            tenant,
            ch.contract_id,
            'change_returned',
            `${ref} devolvido para ${WORKFLOW_STEPS[body.stepCode].toLowerCase()}`,
            { changeId: id },
          );
          break;
        }
        case 'solicitar_documentos': {
          requireStatus(['solicitada', 'em_instrucao', 'aguardando_decisao']);
          await setChange(
            sql`status = 'aguardando_documentos', step_due_on = ${body.dueOn ?? null}`,
          );
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'pendencia',
            stepCode: ch.current_step,
            fromStatus: ch.status,
            toStatus: 'aguardando_documentos',
            dueOn: body.dueOn ?? null,
            text: body.text,
          });
          break;
        }
        case 'manifestar': {
          requireStatus(OPEN);
          const stepCode = OPINION_STEP[body.opinionKind];
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'manifestacao',
            opinionKind: body.opinionKind,
            stepCode,
            text: body.text,
            documentId: body.documentId ?? null,
          });
          if (ch.status === 'solicitada') {
            await setChange(sql`status = 'em_instrucao'`);
          }
          if (!steps.some((s) => s.stepCode === stepCode)) {
            warnings.push('Esta manifestação não é uma etapa do fluxo desta trilha.');
          }
          await this.timeline.record(
            tx,
            tenant,
            ch.contract_id,
            'change_opinion',
            `${ref}: manifestação registrada`,
            { changeId: id, opinionKind: body.opinionKind },
            body.documentId ?? null,
          );
          break;
        }
        case 'enviar_decisao': {
          requireStatus(['solicitada', 'em_instrucao', 'aguardando_documentos']);
          const decision = steps.find((s) => s.stepCode === 'decisao');
          const decisionPos = decision?.position ?? Number.MAX_SAFE_INTEGER;
          await this.assertRequiredVisited(tx, id, steps, decisionPos, 0);
          const dueOn = decision?.dueDays ? addDays(today, decision.dueDays) : null;
          await setChange(sql`status = 'aguardando_decisao', current_step = 'decisao',
            step_due_on = ${dueOn}, analyzed_on = coalesce(analyzed_on, ${today}::date)`);
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'encaminhamento',
            stepCode: 'decisao',
            fromStatus: ch.status,
            toStatus: 'aguardando_decisao',
            assignedRoleCode: decision?.roleCode ?? null,
            dueOn,
            text: body.text,
          });
          await this.timeline.record(
            tx,
            tenant,
            ch.contract_id,
            'change_forwarded',
            `${ref} enviado para decisão`,
            { changeId: id },
          );
          break;
        }
        case 'decidir': {
          requireStatus(['aguardando_decisao']);
          if (ch.created_by) {
            await this.sod.assertDifferentUsers(
              tx,
              'change_request_vs_decide',
              tenant.userId,
              ch.created_by,
            );
          }
          const status: ChangeStatus =
            body.decision === 'deferido'
              ? 'deferida'
              : body.decision === 'deferido_parcialmente'
                ? 'deferida_parcialmente'
                : 'indeferida';
          if (body.decision === 'indeferido' && (body.lines.length > 0 || body.approvedAmount)) {
            fieldError('lines', 'o indeferimento não aprova valores');
          }
          await this.applyLineDecisions(tx, tenant, id, body.lines);
          if (body.decision === 'deferido_parcialmente') {
            const { rows } = await tx.execute(sql`
              select 1 from contracts.contract_change_lines
              where change_id = ${id} and (approved_amount is not null
                or approved_quantity_delta is not null or approved_unit_price is not null
                or approved_term_ends is not null)`);
            if (!rows[0] && !body.approvedAmount) {
              fieldError('lines', 'no deferimento parcial, informe o que foi aprovado');
            }
          }
          const next =
            status === 'indeferida'
              ? 'encerramento'
              : (steps.find((s) => s.position > this.positionOf(steps, 'decisao'))?.stepCode ??
                null);
          await setChange(sql`status = ${status}, decision = ${body.decision},
            decision_basis = ${body.text}, decided_at = now(), decided_by = ${tenant.userId},
            authorized_on = ${body.authorizedOn ?? (status === 'indeferida' ? null : today)},
            analyzed_amount = coalesce(${body.analyzedAmount ?? null}::numeric, analyzed_amount),
            approved_amount = ${body.approvedAmount ?? null},
            current_step = ${next}, step_due_on = null`);
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'decisao',
            stepCode: 'decisao',
            fromStatus: ch.status,
            toStatus: status,
            text: body.text,
          });
          await this.timeline.record(
            tx,
            tenant,
            ch.contract_id,
            'change_decided',
            `${ref} ${CHANGE_STATUSES[status].toLowerCase()}${
              body.approvedAmount ? ` (${brl(body.approvedAmount)})` : ''
            }`,
            { changeId: id, decision: body.decision },
          );
          break;
        }
        case 'cancelar': {
          requireStatus([...OPEN, 'deferida', 'deferida_parcialmente', 'em_formalizacao']);
          if (ch.instrument_id) {
            throw new ProblemException(
              'invalidState',
              'Desvincule o pedido do instrumento antes de cancelá-lo.',
            );
          }
          await setChange(sql`status = 'cancelada', status_reason = ${body.text},
            step_due_on = null`);
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'situacao',
            stepCode: ch.current_step,
            fromStatus: ch.status,
            toStatus: 'cancelada',
            text: body.text,
          });
          await this.timeline.record(
            tx,
            tenant,
            ch.contract_id,
            'change_cancelled',
            `${ref} cancelado`,
            { changeId: id },
          );
          break;
        }
        case 'encerrar': {
          requireStatus(['indeferida', 'formalizada']);
          await setChange(sql`status = 'encerrada', current_step = null, step_due_on = null`);
          await this.step(tx, tenant, ch.contract_id, id, {
            action: 'situacao',
            stepCode: 'encerramento',
            fromStatus: ch.status,
            toStatus: 'encerrada',
            text: body.text,
          });
          break;
        }
      }
      await this.audit.record(tx, tenant, {
        action: `contract_change.${body.action}`,
        entityType: 'contract_change',
        entityId: id,
        before: { status: ch.status, currentStep: ch.current_step },
        after: { ...body },
        reason: body.text,
      });
      return { id, warnings };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async filters(
    tx: Transaction,
    tenant: TenantRequestContext,
    q: ReturnType<typeof changeListQuerySchema.parse>,
  ): Promise<SQL> {
    const v = await this.access.visibility(tx, tenant);
    const where: SQL[] = [sql`c.deleted_at is null`, v.where];
    if (q.contractId) where.push(sql`ch.contract_id = ${q.contractId}`);
    if (q.organizationId) where.push(sql`c.organization_id = ${q.organizationId}`);
    if (q.supplierId) where.push(sql`c.supplier_id = ${q.supplierId}`);
    if (q.changeTypeId) where.push(sql`ch.change_type_id = ${q.changeTypeId}`);
    if (q.track) where.push(sql`ch.track = ${q.track}`);
    if (q.status) where.push(sql`ch.status = ${q.status}`);
    if (q.year) where.push(sql`ch.year = ${q.year}`);
    if (q.requestedFrom) where.push(sql`ch.requested_on >= ${q.requestedFrom}`);
    if (q.requestedTo) where.push(sql`ch.requested_on <= ${q.requestedTo}`);
    switch (q.group) {
      case 'abertos':
        where.push(sql`ch.status in ${statusList(OPEN)}`);
        break;
      case 'aguardando_decisao':
        where.push(sql`ch.status = 'aguardando_decisao'`);
        break;
      case 'aguardando_formalizacao':
        where.push(sql`ch.status in ${statusList(CHANGE_AWAITING_FORMALIZATION)}`);
        break;
      case 'atrasados':
        where.push(sql`ch.status in ${statusList(OPEN)} and ch.step_due_on is not null
          and ch.step_due_on < (now() at time zone 'America/Sao_Paulo')::date`);
        break;
      case 'concluidos':
        where.push(sql`ch.status in ('formalizada', 'encerrada', 'indeferida', 'cancelada')`);
        break;
    }
    const term = likePattern(q.q);
    if (term) {
      where.push(sql`(ch.description ilike ${term} escape '\\' or c.number ilike ${term} escape '\\'
        or s.name ilike ${term} escape '\\' or t.name ilike ${term} escape '\\')`);
    }
    return sql.join(where, sql` and `);
  }

  /**
   * Gestor e fiscais designados pedem e se manifestam pela designação (art. 117); os demais,
   * pelo alcance do perfil (entidade ou unidade).
   */
  private async lockTo(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    permission: string,
  ): Promise<LockedContract> {
    if (permission === CHANGE_REQUEST || permission === CHANGE_REVIEW) {
      const roles = await this.access.designationRoles(tx, tenant, contractId);
      if (roles.length > 0) {
        return this.access.lockForInspection(tx, tenant, contractId, permission);
      }
    }
    return this.access.lockForWrite(tx, tenant, contractId, permission);
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<ChangeRow>(sql`
      ${CHANGE_SELECT}
      where ch.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Pedido de alteração não encontrado.');
    return rows[0];
  }

  private async lockChange(tx: Transaction, tenant: TenantRequestContext, id: string) {
    await tx.execute(sql`select 1 from contracts.contract_changes where id = ${id} for update`);
    return this.loadVisible(tx, tenant, id);
  }

  /** Quem registrou edita o próprio pedido; o setor que instrui a trilha edita qualquer um. */
  private async editPermission(
    tx: Transaction,
    tenant: TenantRequestContext,
    ch: ChangeRow,
  ): Promise<string> {
    const perms = await this.access.permissions(tx, tenant);
    const instruct = TRACK_PERMISSION[ch.track];
    if (perms.has(instruct)) return instruct;
    if (ch.created_by === tenant.userId && perms.has(CHANGE_REQUEST)) return CHANGE_REQUEST;
    throw new ProblemException('permissionDenied', undefined, { permission: instruct });
  }

  private async actionPermission(
    tx: Transaction,
    tenant: TenantRequestContext,
    ch: ChangeRow,
    action: ChangeAction,
  ): Promise<string> {
    if (action === 'manifestar') return this.require(tx, tenant, CHANGE_REVIEW);
    if (action === 'decidir') return this.require(tx, tenant, CHANGE_DECIDE);
    if (action === 'cancelar') return this.editPermission(tx, tenant, ch);
    return this.require(tx, tenant, TRACK_PERMISSION[ch.track]);
  }

  private async require(tx: Transaction, tenant: TenantRequestContext, permission: string) {
    const perms = await this.access.permissions(tx, tenant);
    if (!perms.has(permission)) {
      throw new ProblemException('permissionDenied', undefined, { permission });
    }
    return permission;
  }

  private async templateSteps(tx: Transaction, templateId: string) {
    const { rows } = await tx.execute<{
      position: number;
      step_code: WorkflowStep;
      role_code: string | null;
      due_days: number | null;
      required: boolean;
    }>(sql`
      select position, step_code, role_code, due_days, required
      from contracts.change_workflow_steps where template_id = ${templateId}
      order by position`);
    return rows.map((r) => ({
      position: r.position,
      stepCode: r.step_code,
      roleCode: r.role_code,
      dueDays: r.due_days,
      required: r.required,
    }));
  }

  private findStep(steps: Awaited<ReturnType<typeof this.templateSteps>>, code: WorkflowStep) {
    const s = steps.find((x) => x.stepCode === code);
    if (!s) fieldError('stepCode', 'esta etapa não faz parte do fluxo desta trilha');
    return s;
  }

  private positionOf(steps: Awaited<ReturnType<typeof this.templateSteps>>, code: string | null) {
    return steps.find((x) => x.stepCode === code)?.position ?? 0;
  }

  /** Etapas obrigatórias anteriores ao destino precisam ter sido cumpridas (sem pular). */
  private async assertRequiredVisited(
    tx: Transaction,
    changeId: string,
    steps: Awaited<ReturnType<typeof this.templateSteps>>,
    targetPos: number,
    currentPos: number,
  ) {
    const visited = await this.visitedSteps(tx, changeId);
    const missing = steps.filter(
      (s) =>
        s.required &&
        s.position < targetPos &&
        s.position !== currentPos &&
        !visited.has(s.stepCode),
    );
    // A etapa atual conta como cumprida quando é a de origem do encaminhamento.
    if (missing.length > 0) {
      throw new ProblemException(
        'invalidState',
        `Etapas obrigatórias ainda não cumpridas: ${missing
          .map((s) => WORKFLOW_STEPS[s.stepCode].toLowerCase())
          .join(', ')}.`,
        { missingSteps: missing.map((s) => s.stepCode) },
      );
    }
  }

  private async visitedSteps(tx: Transaction, changeId: string): Promise<Set<WorkflowStep>> {
    const { rows } = await tx.execute<{ step_code: WorkflowStep }>(sql`
      select distinct step_code from contracts.contract_change_steps
      where change_id = ${changeId} and step_code is not null
        and action in ('situacao', 'encaminhamento', 'manifestacao', 'despacho', 'decisao')`);
    return new Set(rows.map((r) => r.step_code));
  }

  private async assertLines(tx: Transaction, contractId: string, lines: ChangeLineInput[]) {
    const ids = [...new Set(lines.map((l) => l.contractItemId).filter(Boolean))] as string[];
    for (const itemId of ids) {
      const { rows } = await tx.execute(sql`
        select 1 from contracts.contract_items where id = ${itemId} and contract_id = ${contractId}`);
      if (!rows[0]) fieldError('lines', 'item deste contrato não encontrado');
    }
    const commitments = [...new Set(lines.map((l) => l.commitmentId).filter(Boolean))] as string[];
    for (const commitmentId of commitments) {
      const { rows } = await tx.execute(sql`
        select 1 from contracts.commitments where id = ${commitmentId} and contract_id = ${contractId}`);
      if (!rows[0]) fieldError('lines', 'empenho deste contrato não encontrado');
    }
  }

  private async insertLines(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    changeId: string,
    lines: ChangeLineInput[],
  ) {
    for (const [i, line] of lines.entries()) {
      await changeGuard(
        tx.execute(sql`
          insert into contracts.contract_change_lines
            (tenant_id, contract_id, change_id, position,
             ${sql.raw(LINE_COLUMNS.map(([, c]) => c).join(', '))}, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${changeId}, ${i + 1},
            ${sql.join(
              LINE_COLUMNS.map(([k]) => sql`${line[k] ?? null}`),
              sql`, `,
            )}, ${tenant.userId}, ${tenant.userId})`),
      );
    }
  }

  private async applyLineDecisions(
    tx: Transaction,
    tenant: TenantRequestContext,
    changeId: string,
    lines: Extract<ChangeActionInput, { action: 'decidir' }>['lines'],
  ) {
    for (const l of lines) {
      const { rows } = await changeGuard(
        tx.execute(sql`
          update contracts.contract_change_lines set
            analyzed_amount = ${l.analyzedAmount ?? null},
            approved_amount = ${l.approvedAmount ?? null},
            approved_quantity_delta = ${l.approvedQuantityDelta ?? null},
            approved_unit_price = ${l.approvedUnitPrice ?? null},
            approved_term_ends = ${l.approvedTermEnds ?? null},
            updated_by = ${tenant.userId}
          where id = ${l.id} and change_id = ${changeId}
          returning id`),
      );
      if (!rows[0]) fieldError('lines', 'alteração não pertence a este pedido');
    }
  }

  private async step(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    changeId: string,
    s: {
      action: string;
      stepCode?: WorkflowStep | null;
      opinionKind?: string | null;
      fromStatus?: ChangeStatus | null;
      toStatus?: ChangeStatus | null;
      assignedRoleCode?: string | null;
      assignedMembershipId?: string | null;
      dueOn?: string | null;
      text: string;
      documentId?: string | null;
    },
  ) {
    await changeGuard(
      tx.execute(sql`
        insert into contracts.contract_change_steps
          (tenant_id, contract_id, change_id, step_code, action, opinion_kind, from_status,
           to_status, assigned_role_code, assigned_membership_id, due_on, text, document_id,
           created_by)
        values (${tenant.tenantId}, ${contractId}, ${changeId}, ${s.stepCode ?? null}, ${s.action},
          ${s.opinionKind ?? null}, ${s.fromStatus ?? null}, ${s.toStatus ?? null},
          ${s.assignedRoleCode ?? null}, ${s.assignedMembershipId ?? null}, ${s.dueOn ?? null},
          ${s.text}, ${s.documentId ?? null}, ${tenant.userId})`),
    );
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ChangeDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows } = await tx.execute<{
      origin: ChangeDetail['origin'];
      initiative: ChangeDetail['initiative'];
      legal_basis: string | null;
      justification: string;
      facts: string | null;
      events_start_on: string | null;
      events_end_on: string | null;
      analyzed_on: string | null;
      authorized_on: string | null;
      effects_start_on: string | null;
      org_unit_id: string | null;
      org_unit_name: string | null;
      instrument_choice_reason: string | null;
      limit_scope: ChangeDetail['limitScope'];
      limit_override_reason: string | null;
      analyzed_amount: string | null;
      decision_basis: string | null;
      decided_at: Date | null;
      decided_by_name: string | null;
      status_reason: string | null;
      created_by_name: string | null;
    }>(sql`
      select ch.origin, ch.initiative, ch.legal_basis, ch.justification, ch.facts,
        ch.events_start_on::text as events_start_on, ch.events_end_on::text as events_end_on,
        ch.analyzed_on::text as analyzed_on, ch.authorized_on::text as authorized_on,
        ch.effects_start_on::text as effects_start_on, ch.org_unit_id, u.name as org_unit_name,
        ch.instrument_choice_reason, ch.limit_scope, ch.limit_override_reason,
        ch.analyzed_amount::text as analyzed_amount, ch.decision_basis, ch.decided_at,
        ud.full_name as decided_by_name, ch.status_reason, uc.full_name as created_by_name
      from contracts.contract_changes ch
      left join core.organizational_units u on u.tenant_id = ch.tenant_id and u.id = ch.org_unit_id
      left join core.users ud on ud.id = ch.decided_by
      left join core.users uc on uc.id = ch.created_by
      where ch.id = ${id}`);
    const d = rows[0]!;

    const { rows: lineRows } = await tx.execute<Record<string, unknown>>(sql`
      select l.id, l.position, l.nature, l.direction, l.contract_item_id,
        ci.position as item_position, ci.description as item_description, ci.unit as item_unit,
        ci.quantity::text as item_quantity, ci.unit_price::text as item_unit_price,
        l.new_item_description, l.new_item_unit, l.quantity_delta::text as quantity_delta,
        l.unit_price_after::text as unit_price_after,
        l.reference_unit_price::text as reference_unit_price,
        l.original_discount_pct::text as original_discount_pct,
        l.term_ends_after::text as term_ends_after, l.clause_reference, l.text_before,
        l.text_after, l.description, l.effects_on::text as effects_on,
        l.requested_amount::text as requested_amount, l.analyzed_amount::text as analyzed_amount,
        l.approved_amount::text as approved_amount,
        l.approved_quantity_delta::text as approved_quantity_delta,
        l.approved_unit_price::text as approved_unit_price,
        l.approved_term_ends::text as approved_term_ends, l.cadastral_field, l.commitment_id,
        cm.number as commitment_number, cm.year as commitment_year,
        case
          when l.nature in ('quantitativa', 'qualitativa') and l.quantity_delta is not null then
            round(l.quantity_delta * coalesce(
              case when l.contract_item_id is not null then contracts.item_price_on(
                l.tenant_id, l.contract_item_id,
                coalesce(l.effects_on, (now() at time zone 'America/Sao_Paulo')::date)) end,
              l.unit_price_after), 2)::text
          when l.nature = 'valor' then
            (case when l.direction = 'supressao' then -l.requested_amount else l.requested_amount end)::text
        end as estimated_amount
      from contracts.contract_change_lines l
      left join contracts.contract_items ci on ci.tenant_id = l.tenant_id and ci.id = l.contract_item_id
      left join contracts.commitments cm on cm.tenant_id = l.tenant_id and cm.id = l.commitment_id
      where l.change_id = ${id}
      order by l.position`);
    const lines: ChangeLine[] = lineRows.map((l) => ({
      id: l.id as string,
      position: l.position as number,
      nature: l.nature as ChangeLine['nature'],
      direction: l.direction as ChangeLine['direction'],
      contractItem: l.contract_item_id
        ? {
            id: l.contract_item_id as string,
            position: l.item_position as number,
            description: l.item_description as string,
            unit: l.item_unit as string,
            quantity: l.item_quantity as string,
            unitPrice: l.item_unit_price as string,
          }
        : null,
      newItemDescription: l.new_item_description as string | null,
      newItemUnit: l.new_item_unit as string | null,
      quantityDelta: l.quantity_delta as string | null,
      unitPriceAfter: l.unit_price_after as string | null,
      referenceUnitPrice: l.reference_unit_price as string | null,
      originalDiscountPct: l.original_discount_pct as string | null,
      termEndsAfter: l.term_ends_after as string | null,
      clauseReference: l.clause_reference as string | null,
      textBefore: l.text_before as string | null,
      textAfter: l.text_after as string | null,
      description: l.description as string | null,
      effectsOn: l.effects_on as string | null,
      requestedAmount: l.requested_amount as string | null,
      analyzedAmount: l.analyzed_amount as string | null,
      approvedAmount: l.approved_amount as string | null,
      approvedQuantityDelta: l.approved_quantity_delta as string | null,
      approvedUnitPrice: l.approved_unit_price as string | null,
      approvedTermEnds: l.approved_term_ends as string | null,
      cadastralField: l.cadastral_field as ChangeLine['cadastralField'],
      commitment: l.commitment_id
        ? {
            id: l.commitment_id as string,
            number: l.commitment_number as string,
            year: l.commitment_year as number,
          }
        : null,
      estimatedAmount: l.estimated_amount as string | null,
    }));

    const { rows: stepRows } = await tx.execute<{
      id: string;
      step_code: WorkflowStep | null;
      action: ChangeStepRecord['action'];
      opinion_kind: ChangeStepRecord['opinionKind'];
      from_status: ChangeStatus | null;
      to_status: ChangeStatus | null;
      assigned_to: string | null;
      assigned_role_code: string | null;
      due_on: string | null;
      text: string;
      document_id: string | null;
      created_at: Date;
      created_by_name: string | null;
    }>(sql`
      select st.id, st.step_code, st.action, st.opinion_kind, st.from_status, st.to_status,
        ua.full_name as assigned_to, st.assigned_role_code, st.due_on::text as due_on, st.text,
        st.document_id, st.created_at, uc.full_name as created_by_name
      from contracts.contract_change_steps st
      left join core.memberships m on m.tenant_id = st.tenant_id and m.id = st.assigned_membership_id
      left join core.users ua on ua.id = m.user_id
      left join core.users uc on uc.id = st.created_by
      where st.change_id = ${id}
      order by st.created_at, st.id`);
    const steps: ChangeStepRecord[] = stepRows.map((s) => ({
      id: s.id,
      stepCode: s.step_code,
      action: s.action,
      opinionKind: s.opinion_kind,
      fromStatus: s.from_status,
      toStatus: s.to_status,
      assignedTo: s.assigned_to ?? s.assigned_role_code,
      dueOn: s.due_on,
      text: s.text,
      documentId: s.document_id,
      createdAt: iso(s.created_at)!,
      createdBy: s.created_by_name,
    }));

    const template = r.workflow_template_id
      ? await this.templateSteps(tx, r.workflow_template_id)
      : [];
    const visited = new Set(steps.map((s) => s.stepCode).filter(Boolean));
    const workflow: ChangeWorkflowProgress[] = template.map((s) => ({
      stepCode: s.stepCode,
      required: s.required,
      roleCode: s.roleCode,
      dueDays: s.dueDays,
      done: visited.has(s.stepCode) && s.stepCode !== r.current_step,
      current: s.stepCode === r.current_step,
    }));

    const perms = await this.access.permissions(tx, tenant);
    const instruct = perms.has(TRACK_PERMISSION[r.track]);
    const own = r.created_by === tenant.userId && perms.has(CHANGE_REQUEST);
    const open = OPEN.includes(r.status);
    const allowed: ChangeAction[] = [];
    if (instruct) {
      if (['solicitada', 'aguardando_documentos', 'aguardando_decisao'].includes(r.status)) {
        allowed.push('instruir');
      }
      if (open) allowed.push('encaminhar', 'devolver');
      if (['solicitada', 'em_instrucao', 'aguardando_decisao'].includes(r.status)) {
        allowed.push('solicitar_documentos');
      }
      if (['solicitada', 'em_instrucao', 'aguardando_documentos'].includes(r.status)) {
        allowed.push('enviar_decisao');
      }
      if (['indeferida', 'formalizada'].includes(r.status)) allowed.push('encerrar');
    }
    if (open && perms.has(CHANGE_REVIEW)) allowed.push('manifestar');
    if (r.status === 'aguardando_decisao' && perms.has(CHANGE_DECIDE)) allowed.push('decidir');
    if (
      (instruct || own) &&
      !r.instrument_id &&
      [...OPEN, ...CHANGE_AWAITING_FORMALIZATION].includes(r.status)
    ) {
      allowed.push('cancelar');
    }

    return {
      ...toChangeSummary(r),
      origin: d.origin,
      initiative: d.initiative,
      legalBasis: d.legal_basis,
      justification: d.justification,
      facts: d.facts,
      eventsStartOn: d.events_start_on,
      eventsEndOn: d.events_end_on,
      analyzedOn: d.analyzed_on,
      authorizedOn: d.authorized_on,
      effectsStartOn: d.effects_start_on,
      orgUnit: d.org_unit_id ? { id: d.org_unit_id, name: d.org_unit_name ?? '' } : null,
      instrumentChoiceReason: d.instrument_choice_reason,
      limitScope: d.limit_scope,
      limitOverrideReason: d.limit_override_reason,
      analyzedAmount: d.analyzed_amount,
      decisionBasis: d.decision_basis,
      decidedAt: iso(d.decided_at),
      decidedBy: d.decided_by_name,
      statusReason: d.status_reason,
      createdBy: d.created_by_name,
      lines,
      steps,
      workflow,
      allowedActions: allowed,
      canEdit: open && (instruct || own),
      history: await recordHistory(tx, [id, ...lines.map((l) => l.id)]),
    };
  }
}
