import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  PR_CANCELLATION_REASONS,
  PR_REQUEST_OPEN,
  PR_REQUEST_STATUSES,
  accessionCreateSchema,
  prRequestActionSchema,
  prRequestListQuerySchema,
  prRequestUpdateSchema,
  type AccessionCreateInput,
  type PrAccessionLimit,
  type PrCancellationReason,
  type PrImpediment,
  type PrPartyKind,
  type PrRequestAction,
  type PrRequestActionInput,
  type PrRequestDetail,
  type PrRequestListResult,
  type PrRequestStatus,
  type PrRequestSummary,
  type PrRequestTrack,
  type PrWorkflowStep,
  type PrWriteResult,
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
import { addDays } from '../changes/shared';
import { iso, todayLocal } from '../inspection/record-history';
import { likePattern } from '../shared';
import {
  PR_READ,
  PR_REQUEST_CREATE,
  PR_REQUEST_DECIDE,
  PR_REQUEST_REVIEW,
  PriceRegistrationAccess,
  type LockedRegistration,
  prGuard,
} from './shared';
import {
  ACCESSION_TRACKS,
  brDate,
  fmt,
  insertStep,
  requestImpediments,
  requestRule,
  templateSteps,
  units,
} from './request-shared';

interface RequestRow extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  track: PrRequestTrack;
  status: PrRequestStatus;
  status_reason: string | null;
  price_registration_id: string;
  pr_number: string;
  pr_year: number;
  pr_object: string;
  party_id: string | null;
  party_name: string | null;
  party_kind: string | null;
  party_sphere: string | null;
  description: string;
  justification: string;
  legal_basis: string | null;
  requested_on: string;
  advantage_justification: string | null;
  market_compatibility: string | null;
  manager_consent_on: string | null;
  supplier_consent_on: string | null;
  workflow_template_id: string | null;
  current_step: PrWorkflowStep | null;
  step_due_on: string | null;
  overdue: boolean;
  impediments: PrImpediment[];
  override_reason: string | null;
  decision: PrRequestDetail['decision'];
  decision_basis: string | null;
  decided_at: Date | null;
  authorized_on: string | null;
  expires_on: string | null;
  registration_supplier_id: string | null;
  supplier_name: string | null;
  supplier_status: string | null;
  cancellation_reason: PrCancellationReason | null;
  notice_on: string | null;
  defense_on: string | null;
  keep_without_new_contracts: boolean;
  created_at: Date;
  created_by: string | null;
}

const OPEN_SQL = sql.join(
  PR_REQUEST_OPEN.map((s) => sql`${s}`),
  sql`, `,
);

const REQUEST_SELECT = sql`
  select r.id, r.number, r.year, r.track, r.status, r.status_reason, r.price_registration_id,
    pr.number as pr_number, pr.year as pr_year, pr.object as pr_object,
    r.party_id, coalesce(o.name, ea.name) as party_name, p.kind as party_kind,
    coalesce(ea.sphere, case when p.organization_id is not null then t.sphere end) as party_sphere,
    r.description, r.justification, r.legal_basis, r.requested_on::text as requested_on,
    r.advantage_justification, r.market_compatibility,
    r.manager_consent_on::text as manager_consent_on, r.supplier_consent_on::text as supplier_consent_on,
    r.workflow_template_id, r.current_step, r.step_due_on::text as step_due_on,
    (r.step_due_on is not null and r.step_due_on < (now() at time zone 'America/Sao_Paulo')::date
      and r.status in (${OPEN_SQL})) as overdue,
    r.impediments, r.override_reason, r.decision, r.decision_basis, r.decided_at,
    r.authorized_on::text as authorized_on, r.expires_on::text as expires_on,
    r.registration_supplier_id, s.name as supplier_name, rs.status as supplier_status,
    r.cancellation_reason, r.notice_on::text as notice_on, r.defense_on::text as defense_on,
    r.keep_without_new_contracts, r.created_at, r.created_by
  from contracts.price_registration_requests r
  join contracts.price_registrations pr on pr.tenant_id = r.tenant_id and pr.id = r.price_registration_id
  join core.tenants t on t.id = r.tenant_id
  left join contracts.price_registration_parties p on p.tenant_id = r.tenant_id and p.id = r.party_id
  left join core.organizations o on o.tenant_id = p.tenant_id and o.id = p.organization_id
  left join contracts.external_agencies ea on ea.tenant_id = p.tenant_id and ea.id = p.external_agency_id
  left join contracts.price_registration_suppliers rs
    on rs.tenant_id = r.tenant_id and rs.id = r.registration_supplier_id
  left join contracts.suppliers s on s.tenant_id = rs.tenant_id and s.id = rs.supplier_id`;

const toSummary = (r: RequestRow): PrRequestSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  track: r.track,
  status: r.status,
  priceRegistration: {
    id: r.price_registration_id,
    number: r.pr_number,
    year: r.pr_year,
    object: r.pr_object,
  },
  partyName: r.party_name ?? r.supplier_name,
  description: r.description,
  requestedOn: r.requested_on,
  currentStep: r.current_step,
  stepDueOn: r.step_due_on,
  overdue: r.overdue,
  expiresOn: r.expires_on,
  impediments: r.impediments.length,
  createdAt: iso(r.created_at)!,
});

/** Etapa do fluxo que muda a situação enquanto o pedido está aberto. */
const STEP_STATUS: Partial<Record<PrWorkflowStep, PrRequestStatus>> = {
  consulta_gerenciador: 'aguardando_gerenciador',
  aceite_fornecedor: 'aguardando_fornecedor',
  decisao: 'aguardando_decisao',
};

type DecideInput = Extract<PrRequestActionInput, { action: 'decidir' }>;

/**
 * Procedimentos das atas (fase 08, entrega 3): adesão recebida (o órgão gerencia a ata e outro
 * órgão pede para aderir) e adesão solicitada (o órgão pede adesão à ata de outro). Requisitos
 * do art. 86, § 2º; impedimentos aparentes de limite e de quem pode aderir (§§ 3º a 5º e 8º), que
 * exigem fundamentação para autorizar; autorização só depois do aceite do fornecedor (Decreto
 * 11.462/2023, art. 31, § 1º); reserva da quantidade e prazo para contratar.
 */
@ApiTags('Atas de registro de preços')
@Controller({ version: '1' })
@RequireModule('contracts.price_registration')
export class PriceRegistrationRequestsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: PriceRegistrationAccess,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  @Get('pr-requests')
  @RequirePermission(PR_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: Record<string, string>,
  ): Promise<PrRequestListResult> {
    const q = parseQuery(prRequestListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where: SQL[] = [sql`pr.deleted_at is null`, await this.access.visibility(tx, tenant)];
      if (q.priceRegistrationId)
        where.push(sql`r.price_registration_id = ${q.priceRegistrationId}`);
      if (q.track) where.push(sql`r.track = ${q.track}`);
      if (q.status) where.push(sql`r.status = ${q.status}`);
      switch (q.group) {
        case 'abertos':
          where.push(sql`r.status in (${OPEN_SQL})`);
          break;
        case 'aguardando_decisao':
          where.push(sql`r.status = 'aguardando_decisao'`);
          break;
        case 'autorizadas':
          where.push(sql`r.status in ('autorizada', 'contratada')`);
          break;
        case 'a_vencer':
          where.push(sql`r.status in ('autorizada', 'contratada') and r.expires_on is not null
            and r.expires_on <= (now() at time zone 'America/Sao_Paulo')::date + 15`);
          break;
        case 'concluidos':
          where.push(sql`r.status in ('recusada', 'expirada', 'cancelada', 'encerrada')`);
          break;
      }
      const term = likePattern(q.q);
      if (term) {
        where.push(sql`(r.description ilike ${term} escape '\\' or pr.number ilike ${term} escape '\\'
          or pr.object ilike ${term} escape '\\' or ea.name ilike ${term} escape '\\'
          or o.name ilike ${term} escape '\\')`);
      }
      const cond = sql.join(where, sql` and `);
      const { rows: count } = await tx.execute<{ total: number }>(sql`
        select count(*)::int as total from (${REQUEST_SELECT} where ${cond}) x`);
      const { rows } = await tx.execute<RequestRow>(sql`
        ${REQUEST_SELECT} where ${cond}
        order by (r.status in (${OPEN_SQL})) desc, r.step_due_on nulls last, r.created_at desc
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      return {
        items: rows.map(toSummary),
        total: count[0]!.total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  @Get('pr-requests/:id')
  @RequirePermission(PR_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PrRequestDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const r = await this.loadVisible(tx, tenant, id);
      return this.toDetail(tx, tenant, r);
    });
  }

  /** Limites de adesão de cada item da ata, pela regra vigente hoje. */
  @Get('price-registrations/:id/accession-limits')
  @RequirePermission(PR_READ)
  limits(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ rule: { code: string } | null; items: PrAccessionLimit[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, id);
      const { rows } = await tx.execute<{
        item_id: string;
        number: number;
        description: string;
        registered_quantity: string;
        accession_used: string;
        rule_code: string | null;
        per_agency_limit: string | null;
        total_limit: string | null;
        total_available: string | null;
      }>(sql`
        select l.item_id, l.number, i.description, l.registered_quantity::text,
          l.accession_used::text, l.rule_code, l.per_agency_limit::text, l.total_limit::text,
          l.total_available::text
        from contracts.price_registration_accession_limits l
        join contracts.price_registration_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
        where l.price_registration_id = ${id}
        order by l.number`);
      return {
        rule: rows[0]?.rule_code ? { code: rows[0].rule_code } : null,
        items: rows.map((r) => ({
          itemId: r.item_id,
          number: r.number,
          description: r.description,
          registeredQuantity: r.registered_quantity,
          accessionUsed: r.accession_used,
          perAgencyLimit: r.per_agency_limit,
          totalLimit: r.total_limit,
          totalAvailable: r.total_available,
        })),
      };
    });
  }

  @Post('price-registrations/:id/accessions')
  @RequirePermission(PR_REQUEST_CREATE)
  createAccession(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(accessionCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_REQUEST_CREATE);
      const { rows: meta } = await tx.execute<{ allows_accession: boolean }>(sql`
        select allows_accession from contracts.price_registrations where id = ${id}`);
      if (pr.status !== 'vigente') {
        throw new ProblemException('invalidState', 'Só ata vigente recebe pedido de adesão.');
      }
      if (!meta[0]!.allows_accession) {
        throw new ProblemException('invalidState', 'A ata não admite adesão de não participantes.');
      }
      let track: PrRequestTrack;
      let partyId: string;
      if (pr.role === 'gerenciador') {
        track = 'adesao_recebida';
        partyId = await this.adherentParty(tx, tenant, pr, body);
      } else if (pr.role === 'aderente') {
        track = 'adesao_solicitada';
        const { rows } = await tx.execute<{ id: string }>(sql`
          select id from contracts.price_registration_parties
          where price_registration_id = ${id} and kind = 'nao_participante'
            and organization_id = ${pr.organization_id}`);
        if (!rows[0]) {
          throw new ProblemException('invalidState', 'A ata não tem o órgão como aderente.');
        }
        partyId = rows[0].id;
      } else {
        throw new ProblemException(
          'invalidState',
          'O órgão participante contrata pela quantidade que lhe coube; adesão é de não participante.',
        );
      }
      await this.assertLines(tx, id, body.lines);
      const { rows: flows } = await tx.execute<{ id: string }>(sql`
        select id from contracts.change_workflow_templates
        where track = ${track} and is_default and active`);
      const workflowId = flows[0]?.id ?? null;
      const steps = workflowId ? await templateSteps(tx, workflowId) : [];
      const today = await todayLocal(tx);
      const { rows } = await prGuard(
        tx.execute<{ id: string; number: number; year: number }>(sql`
          insert into contracts.price_registration_requests
            (tenant_id, price_registration_id, track, number, year, status, party_id, description,
             justification, legal_basis, requested_on, advantage_justification,
             market_compatibility, workflow_template_id, current_step, step_due_on,
             created_by, updated_by)
          values (${tenant.tenantId}, ${id}, ${track}, 0, ${Number(body.requestedOn.slice(0, 4))},
            'em_instrucao', ${partyId}, ${body.description}, ${body.justification},
            ${body.legalBasis ?? 'Lei 14.133/2021, art. 86, § 2º'}, ${body.requestedOn},
            ${body.advantageJustification}, ${body.marketCompatibility}, ${workflowId},
            ${steps[0]?.stepCode ?? 'registro'},
            ${steps[0]?.dueDays ? addDays(today, steps[0].dueDays) : null},
            ${tenant.userId}, ${tenant.userId})
          returning id, number, year`),
      );
      const req = rows[0]!;
      await this.insertLines(tx, tenant, id, req.id, partyId, body.lines);
      const impediments = await requestImpediments(tx, tenant.tenantId, req.id);
      await tx.execute(sql`
        update contracts.price_registration_requests
        set impediments = ${JSON.stringify(impediments)}::jsonb where id = ${req.id}`);
      await insertStep(tx, tenant, id, req.id, {
        action: 'situacao',
        stepCode: steps[0]?.stepCode ?? 'registro',
        toStatus: 'em_instrucao',
        text: `Pedido de adesão ${req.number}/${req.year} registrado`,
      });
      await this.audit.record(tx, tenant, {
        action: 'pr_request.created',
        entityType: 'pr_request',
        entityId: req.id,
        after: { priceRegistrationId: id, track, ...body },
      });
      return { id: req.id, warnings: impediments.map((i) => i.message) };
    });
  }

  /** Edição do pedido aberto; `lines` substitui todas as linhas e recalcula os impedimentos. */
  @Patch('pr-requests/:id')
  @RequirePermission(PR_REQUEST_CREATE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prRequestUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const r = await this.lockRequest(tx, tenant, id, PR_REQUEST_CREATE);
      if (!PR_REQUEST_OPEN.includes(r.status) || r.status === 'aguardando_decisao') {
        throw new ProblemException(
          'invalidState',
          `O pedido está "${PR_REQUEST_STATUSES[r.status]}": só muda durante a instrução.`,
        );
      }
      const cols: Record<string, string> = {
        description: 'description',
        justification: 'justification',
        legalBasis: 'legal_basis',
        requestedOn: 'requested_on',
        advantageJustification: 'advantage_justification',
        marketCompatibility: 'market_compatibility',
      };
      const fields = Object.keys(cols).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await prGuard(
          tx.execute(sql`
            update contracts.price_registration_requests set
              ${sql.join(
                fields.map(
                  (k) =>
                    sql`${sql.raw(cols[k]!)} = ${(body as Record<string, unknown>)[k] ?? null}`,
                ),
                sql`, `,
              )}, version = version + 1, updated_by = ${tenant.userId}
            where id = ${id}`),
        );
      }
      if (body.lines) {
        await this.assertLines(tx, r.price_registration_id, body.lines);
        await tx.execute(
          sql`delete from contracts.price_registration_request_lines where request_id = ${id}`,
        );
        await this.insertLines(tx, tenant, r.price_registration_id, id, r.party_id!, body.lines);
      }
      const impediments = await requestImpediments(tx, tenant.tenantId, id);
      await tx.execute(sql`
        update contracts.price_registration_requests
        set impediments = ${JSON.stringify(impediments)}::jsonb where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'pr_request.updated',
        entityType: 'pr_request',
        entityId: id,
        after: body as Record<string, unknown>,
      });
      return { id, warnings: impediments.map((i) => i.message) };
    });
  }

  @Post('pr-requests/:id/actions')
  @RequirePermission(PR_READ)
  act(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prRequestActionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const permission =
        body.action === 'decidir' || body.action === 'prorrogar_prazo'
          ? PR_REQUEST_DECIDE
          : body.action === 'manifestar'
            ? PR_REQUEST_REVIEW
            : PR_REQUEST_CREATE;
      const r = await this.lockRequest(tx, tenant, id, permission);
      const warnings = await this.apply(tx, tenant, r, body);
      await this.audit.record(tx, tenant, {
        action: `pr_request.${body.action}`,
        entityType: 'pr_request',
        entityId: id,
        before: { status: r.status },
        after: body as unknown as Record<string, unknown>,
        reason: body.text,
      });
      return { id, warnings };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async apply(
    tx: Transaction,
    tenant: TenantRequestContext,
    r: RequestRow,
    body: PrRequestActionInput,
  ): Promise<string[]> {
    const open = PR_REQUEST_OPEN.includes(r.status);
    const today = await todayLocal(tx);
    const set = (fields: SQL) =>
      tx.execute(sql`
        update contracts.price_registration_requests set ${fields},
          version = version + 1, updated_by = ${tenant.userId}
        where id = ${r.id}`);
    const notOpen = () => {
      throw new ProblemException(
        'invalidState',
        `O pedido está "${PR_REQUEST_STATUSES[r.status]}": a ação não cabe nesta situação.`,
      );
    };

    switch (body.action) {
      case 'encaminhar': {
        // de "aguardando decisão", encaminhar devolve o pedido à instrução
        if (!open) notOpen();
        const steps = r.workflow_template_id ? await templateSteps(tx, r.workflow_template_id) : [];
        const target = steps.find((s) => s.stepCode === body.stepCode);
        if (!target) fieldError('stepCode', 'a etapa não faz parte do fluxo deste procedimento');
        if (body.stepCode === 'decisao') fieldError('stepCode', 'use "enviar para decisão"');
        const status = STEP_STATUS[body.stepCode] ?? 'em_instrucao';
        await set(sql`current_step = ${body.stepCode}, status = ${status},
          step_due_on = ${target.dueDays ? addDays(today, target.dueDays) : null}`);
        await insertStep(tx, tenant, r.price_registration_id, r.id, {
          action: r.status === 'aguardando_decisao' ? 'devolucao' : 'encaminhamento',
          stepCode: body.stepCode,
          fromStatus: r.status,
          toStatus: status,
          roleCode: target.roleCode,
          dueOn: target.dueDays ? addDays(today, target.dueDays) : null,
          text: body.text,
        });
        return [];
      }
      case 'manifestar': {
        if (!open) notOpen();
        await insertStep(tx, tenant, r.price_registration_id, r.id, {
          action: 'manifestacao',
          stepCode: r.current_step,
          opinionKind: body.opinionKind,
          text: body.text,
        });
        return [];
      }
      case 'registrar_aceite': {
        if (!open || r.status === 'aguardando_decisao') notOpen();
        if (body.on > today) fieldError('on', 'a data do aceite não pode ser futura');
        if (body.party === 'gerenciador' && r.track !== 'adesao_solicitada') {
          fieldError('party', 'o aceite do gerenciador é da adesão solicitada a outro órgão');
        }
        if (body.party === 'fornecedor' && r.track === 'cancelamento') {
          fieldError('party', 'no cancelamento o fornecedor é notificado e se defende');
        }
        if (body.party === 'orgao_cedente') {
          if (r.track !== 'remanejamento') {
            fieldError('party', 'a concordância do órgão cedente é do remanejamento');
          }
          const { rows } = await tx.execute<{ id: string }>(sql`
            update contracts.price_registration_request_lines
            set from_party_consent_on = ${body.on}, updated_by = ${tenant.userId}
            where request_id = ${r.id}
              ${body.partyId ? sql`and from_party_id = ${body.partyId}` : sql``}
            returning id`);
          if (rows.length === 0) fieldError('partyId', 'o órgão não cede quantidade neste pedido');
          await insertStep(tx, tenant, r.price_registration_id, r.id, {
            action: 'manifestacao',
            stepCode: r.current_step,
            opinionKind: 'orgao_cedente',
            text: body.text,
          });
          return [];
        }
        const column =
          body.party === 'gerenciador' ? sql`manager_consent_on` : sql`supplier_consent_on`;
        const waiting =
          (body.party === 'gerenciador' && r.status === 'aguardando_gerenciador') ||
          (body.party === 'fornecedor' && r.status === 'aguardando_fornecedor');
        await set(sql`${column} = ${body.on}${waiting ? sql`, status = 'em_instrucao'` : sql``}`);
        await insertStep(tx, tenant, r.price_registration_id, r.id, {
          action: 'manifestacao',
          stepCode: r.current_step,
          opinionKind: body.party,
          fromStatus: r.status,
          toStatus: waiting ? 'em_instrucao' : r.status,
          text: body.text,
        });
        return [];
      }
      case 'registrar_notificacao':
      case 'registrar_defesa': {
        if (!open) notOpen();
        if (r.track !== 'cancelamento') {
          fieldError('action', 'notificação e defesa são do cancelamento do registro');
        }
        if (body.on > today) fieldError('on', 'a data não pode ser futura');
        if (body.action === 'registrar_defesa') {
          if (!r.notice_on) fieldError('on', 'registre antes a notificação do fornecedor');
          if (body.on < r.notice_on) fieldError('on', 'a defesa não vem antes da notificação');
          await set(sql`defense_on = ${body.on}`);
        } else {
          await set(sql`notice_on = ${body.on}`);
        }
        await insertStep(tx, tenant, r.price_registration_id, r.id, {
          action: body.action === 'registrar_defesa' ? 'manifestacao' : 'despacho',
          stepCode: r.current_step,
          opinionKind: body.action === 'registrar_defesa' ? 'fornecedor' : undefined,
          text:
            body.action === 'registrar_defesa'
              ? `Defesa do fornecedor em ${brDate(body.on)}: ${body.text}`
              : `Fornecedor notificado em ${brDate(body.on)}: ${body.text}`,
        });
        return [];
      }
      case 'enviar_decisao': {
        if (!open || r.status === 'aguardando_decisao') notOpen();
        const warnings = await this.pendingRequirements(tx, r);
        const steps = r.workflow_template_id ? await templateSteps(tx, r.workflow_template_id) : [];
        const target = steps.find((s) => s.stepCode === 'decisao');
        await set(sql`status = 'aguardando_decisao', current_step = 'decisao',
          step_due_on = ${target?.dueDays ? addDays(today, target.dueDays) : null}`);
        await insertStep(tx, tenant, r.price_registration_id, r.id, {
          action: 'encaminhamento',
          stepCode: 'decisao',
          fromStatus: r.status,
          toStatus: 'aguardando_decisao',
          roleCode: target?.roleCode ?? null,
          text: body.text,
        });
        return warnings;
      }
      case 'decidir':
        return this.decide(tx, tenant, r, body, today);
      case 'prorrogar_prazo': {
        if (
          !ACCESSION_TRACKS.includes(r.track) ||
          !['autorizada', 'contratada'].includes(r.status)
        ) {
          notOpen();
        }
        const { rows } = await tx.execute<{ ends_on: string }>(sql`
          select ends_on::text as ends_on from contracts.price_registrations where id = ${r.price_registration_id}`);
        if (r.expires_on && body.expiresOn <= r.expires_on) {
          fieldError('expiresOn', 'a prorrogação precisa estender o prazo atual');
        }
        if (body.expiresOn > rows[0]!.ends_on) {
          fieldError('expiresOn', 'o prazo para contratar não passa do fim da vigência da ata');
        }
        await set(sql`expires_on = ${body.expiresOn}`);
        await insertStep(tx, tenant, r.price_registration_id, r.id, {
          action: 'despacho',
          stepCode: r.current_step,
          text: `Prazo para contratar prorrogado até ${body.expiresOn}: ${body.text}`,
        });
        return [];
      }
      case 'cancelar': {
        // fora da adesão, a autorização já produziu efeito no livro: não se cancela
        if (!open && !(ACCESSION_TRACKS.includes(r.track) && r.status === 'autorizada')) notOpen();
        if (r.status === 'autorizada') {
          await tx.execute(sql`select contracts.release_accession_reserve(
            ${tenant.tenantId}::uuid, ${r.id}::uuid, ${'Adesão cancelada: reserva liberada'},
            ${today}::date, ${tenant.userId}::uuid)`);
        }
        await set(sql`status = 'cancelada', status_reason = ${body.text}, current_step = null,
          step_due_on = null`);
        await insertStep(tx, tenant, r.price_registration_id, r.id, {
          action: 'situacao',
          fromStatus: r.status,
          toStatus: 'cancelada',
          text: body.text,
        });
        return [];
      }
      case 'encerrar': {
        if (r.status !== 'contratada') notOpen();
        await tx.execute(sql`select contracts.release_accession_reserve(
          ${tenant.tenantId}::uuid, ${r.id}::uuid, ${'Adesão encerrada: sobra da reserva liberada'},
          ${today}::date, ${tenant.userId}::uuid)`);
        await set(sql`status = 'encerrada', status_reason = ${body.text}, current_step = null,
          step_due_on = null`);
        await insertStep(tx, tenant, r.price_registration_id, r.id, {
          action: 'situacao',
          fromStatus: r.status,
          toStatus: 'encerrada',
          text: body.text,
        });
        return [];
      }
    }
  }

  /**
   * O que falta para autorizar, por trilha. Ao enviar para decisão vira aviso; na decisão, as
   * exigências legais viram erro.
   */
  private async pendingRequirements(tx: Transaction, r: RequestRow): Promise<string[]> {
    const list: string[] = [];
    if (ACCESSION_TRACKS.includes(r.track)) {
      if (!r.supplier_consent_on) {
        list.push('Falta o aceite do fornecedor: a adesão não pode ser autorizada sem ele.');
      }
      if (r.track === 'adesao_solicitada' && !r.manager_consent_on) {
        list.push('Falta a anuência do gerenciador: a adesão não pode ser autorizada sem ela.');
      }
    } else if (r.track === 'remanejamento') {
      const { rows } = await tx.execute<{ no_consent: number; to_adherent: number }>(sql`
        select count(*) filter (where l.from_party_consent_on is null)::int as no_consent,
          count(*) filter (where p.kind = 'nao_participante')::int as to_adherent
        from contracts.price_registration_request_lines l
        join contracts.price_registration_parties p on p.tenant_id = l.tenant_id and p.id = l.party_id
        where l.request_id = ${r.id}`);
      if (rows[0]!.no_consent > 0) {
        list.push(
          'Falta a concordância prévia do órgão que cede a quantidade (Decreto 11.462/2023, art. 30, § 4º).',
        );
      }
      if (rows[0]!.to_adherent > 0 && !r.supplier_consent_on) {
        list.push(
          'Remanejamento para não participante: falta o aceite do fornecedor (art. 30, § 5º).',
        );
      }
    } else if (r.track === 'revisao_preco') {
      const { rows } = await tx.execute<{ reductions: number; no_market: number }>(sql`
        select count(*) filter (where l.requested_unit_price
            < contracts.pr_item_price_on(l.tenant_id, l.item_id, (now() at time zone 'America/Sao_Paulo')::date))::int as reductions,
          count(*) filter (where l.market_unit_price is null)::int as no_market
        from contracts.price_registration_request_lines l where l.request_id = ${r.id}`);
      if (rows[0]!.reductions > 0 && !r.supplier_consent_on) {
        list.push(
          'Redução de preço sem o aceite do fornecedor: sem ele, o fornecedor é liberado do compromisso (Decreto 11.462/2023, art. 26).',
        );
      }
      if (rows[0]!.no_market > 0) {
        list.push('Há item sem preço de mercado pesquisado: a revisão precisa dele (art. 25).');
      }
    } else if (r.track === 'cancelamento') {
      if (!r.notice_on && r.cancellation_reason !== 'pedido_fornecedor') {
        list.push('O fornecedor ainda não foi notificado: o cancelamento exige contraditório.');
      } else if (r.notice_on && !r.defense_on) {
        list.push('Não há defesa registrada: confira se o prazo de defesa já terminou.');
      }
    }
    return list;
  }

  /**
   * Decisão da autoridade. Recusar fecha o pedido; autorizar segue a trilha: adesão reserva a
   * quantidade, remanejamento move a quantidade entre as partes, revisão grava o preço novo e
   * cancelamento tira o saldo e muda a situação do fornecedor e dos itens.
   */
  private async decide(
    tx: Transaction,
    tenant: TenantRequestContext,
    r: RequestRow,
    body: DecideInput,
    today: string,
  ): Promise<string[]> {
    if (r.status !== 'aguardando_decisao') {
      throw new ProblemException('invalidState', 'Envie o pedido para decisão antes de decidir.');
    }
    if (r.created_by) {
      await this.sod.assertDifferentUsers(tx, 'pr_request_vs_decide', tenant.userId, r.created_by);
    }
    if (body.decision === 'recusado') {
      await tx.execute(sql`
        update contracts.price_registration_requests
        set status = 'recusada', decision = 'recusado', decision_basis = ${body.text},
          decided_at = now(), decided_by = ${tenant.userId}, current_step = null, step_due_on = null,
          version = version + 1, updated_by = ${tenant.userId}
        where id = ${r.id}`);
      await insertStep(tx, tenant, r.price_registration_id, r.id, {
        action: 'decisao',
        stepCode: 'decisao',
        fromStatus: r.status,
        toStatus: 'recusada',
        text: body.text,
      });
      return [];
    }
    if (r.track !== 'revisao_preco') {
      if (body.effectiveOn) fieldError('effectiveOn', 'a data de vigência é da revisão de preço');
      if (body.lines?.some((l) => l.approvedUnitPrice !== undefined)) {
        fieldError('lines', 'preço aprovado é da revisão de preço');
      }
    }
    if (r.track === 'revisao_preco') return this.authorizeRevision(tx, tenant, r, body, today);
    if (r.track === 'cancelamento') return this.authorizeCancellation(tx, tenant, r, body, today);
    const blocking = await this.pendingRequirements(tx, r);
    if (blocking.length > 0) {
      throw new ProblemException(
        'invalidState',
        r.track === 'remanejamento'
          ? blocking[0]!
          : !r.supplier_consent_on
            ? 'A adesão só é autorizada depois do aceite do fornecedor (Decreto 11.462/2023, art. 31, § 1º).'
            : 'A adesão só é autorizada com a anuência prévia do órgão gerenciador (art. 86, § 2º, III).',
      );
    }
    const { rows: lines } = await tx.execute<{
      id: string;
      item_id: string;
      party_id: string | null;
      from_party_id: string | null;
      requested_quantity: string;
    }>(sql`
      select id, item_id, party_id, from_party_id, requested_quantity::text
      from contracts.price_registration_request_lines
      where request_id = ${r.id} order by position`);
    // trava os itens em ordem fixa antes de calcular os limites
    await this.lockItems(tx, r.id);
    const approved = await this.approvedQuantities(tx, tenant, lines, body);
    const impediments = await requestImpediments(tx, tenant.tenantId, r.id, true);
    if (impediments.length > 0 && !body.overrideReason) {
      throw new ProblemException(
        'invalidState',
        'Há impedimento aparente: fundamente a autorização (análise jurídica) ou recuse o pedido.',
        { errors: impediments.map((i) => ({ field: 'overrideReason', message: i.message })) },
      );
    }
    if (r.track === 'remanejamento') {
      for (const l of lines) {
        const qty = approved.get(l.id)!;
        if (units(qty) === 0) continue;
        const reason = `Remanejamento ${r.number}/${r.year} autorizado`;
        for (const [kind, party] of [
          ['remanejamento_saida', l.from_party_id],
          ['remanejamento_entrada', l.party_id],
        ] as const) {
          await prGuard(
            tx.execute(sql`
              insert into contracts.price_registration_quantity_entries
                (tenant_id, price_registration_id, item_id, party_id, kind, quantity, effective_on,
                 request_id, request_line_id, reason, idempotency_key, created_by)
              values (${tenant.tenantId}, ${r.price_registration_id}, ${l.item_id}, ${party},
                ${kind}, ${qty}, ${today}, ${r.id}, ${l.id}, ${reason}, ${`${kind}:${l.id}`},
                ${tenant.userId})`),
          );
        }
      }
      await this.markAuthorized(tx, tenant, r, body, today, null, impediments);
      return ['Quantidades remanejadas entre os órgãos.'];
    }
    const rule = await requestRule(tx, tenant.tenantId, r.price_registration_id, r.requested_on);
    const { rows: pr } = await tx.execute<{ ends_on: string }>(sql`
      select ends_on::text as ends_on from contracts.price_registrations where id = ${r.price_registration_id}`);
    const days = rule?.accession_contract_days ?? 90;
    const expiresOn = [addDays(today, days), pr[0]!.ends_on].sort()[0]!;
    for (const l of lines) {
      const qty = approved.get(l.id)!;
      if (units(qty) === 0) continue;
      await prGuard(
        tx.execute(sql`
          insert into contracts.price_registration_quantity_entries
            (tenant_id, price_registration_id, item_id, party_id, kind, quantity, effective_on,
             request_id, request_line_id, reason, idempotency_key, created_by)
          values (${tenant.tenantId}, ${r.price_registration_id}, ${l.item_id}, ${r.party_id},
            'reserva', ${qty}, ${today}, ${r.id}, ${l.id},
            ${`Adesão ${r.number}/${r.year} autorizada`}, ${`reserva:${l.id}`}, ${tenant.userId})`),
      );
    }
    await this.markAuthorized(tx, tenant, r, body, today, expiresOn, impediments);
    return [`Reserva feita. Prazo para contratar: até ${brDate(expiresOn)}.`];
  }

  private async lockItems(tx: Transaction, requestId: string) {
    await tx.execute(sql`
      select 1 from contracts.price_registration_items
      where id in (select item_id from contracts.price_registration_request_lines where request_id = ${requestId})
      order by id for update`);
  }

  /** Quantidade autorizada de cada linha: a pedida, ou a informada na autorização parcial. */
  private async approvedQuantities(
    tx: Transaction,
    tenant: TenantRequestContext,
    lines: { id: string; requested_quantity: string }[],
    body: DecideInput,
  ): Promise<Map<string, string>> {
    const approved = new Map(lines.map((l) => [l.id, l.requested_quantity]));
    if (body.decision === 'autorizado_parcialmente') {
      if (!body.lines?.length) fieldError('lines', 'informe a quantidade autorizada de cada item');
      for (const l of body.lines) {
        const requested = approved.get(l.lineId);
        if (requested === undefined) fieldError('lines', 'linha que não é deste pedido');
        if (l.approvedQuantity === undefined) {
          fieldError('lines', 'informe a quantidade autorizada de cada item');
        }
        if (units(l.approvedQuantity) > units(requested)) {
          fieldError('lines', 'a quantidade autorizada não passa da pedida');
        }
        approved.set(l.lineId, l.approvedQuantity);
      }
      if ([...approved.values()].every((q) => units(q) === 0)) {
        fieldError('lines', 'autorize ao menos um item ou recuse o pedido');
      }
    } else if (body.lines?.length) {
      fieldError('lines', 'quantidades por item são da autorização parcial');
    }
    for (const l of lines) {
      await tx.execute(sql`
        update contracts.price_registration_request_lines
        set approved_quantity = ${approved.get(l.id)!}, updated_by = ${tenant.userId}
        where id = ${l.id}`);
    }
    return approved;
  }

  private async markAuthorized(
    tx: Transaction,
    tenant: TenantRequestContext,
    r: RequestRow,
    body: DecideInput,
    today: string,
    expiresOn: string | null,
    impediments: PrImpediment[] = [],
  ) {
    await tx.execute(sql`
      update contracts.price_registration_requests
      set status = 'autorizada', decision = ${body.decision}, decision_basis = ${body.text},
        override_reason = ${body.overrideReason ?? null},
        impediments = ${JSON.stringify(impediments)}::jsonb,
        decided_at = now(), decided_by = ${tenant.userId}, authorized_on = ${today},
        expires_on = ${expiresOn}, current_step = null, step_due_on = null,
        version = version + 1, updated_by = ${tenant.userId}
      where id = ${r.id}`);
    await insertStep(tx, tenant, r.price_registration_id, r.id, {
      action: 'decisao',
      stepCode: 'decisao',
      fromStatus: r.status,
      toStatus: 'autorizada',
      text: body.overrideReason
        ? `${body.text}\n\nFundamentação: ${body.overrideReason}`
        : body.text,
    });
  }

  /**
   * Revisão de preço: grava o preço aprovado no livro de preços a partir de `effectiveOn`
   * (hoje ou depois). Contratos já assinados não mudam (art. 27, § 3º, do Decreto 11.462/2023
   * remete o reequilíbrio deles ao próprio contrato). Redução exige o aceite do fornecedor;
   * aumento não passa do preço de mercado.
   */
  private async authorizeRevision(
    tx: Transaction,
    tenant: TenantRequestContext,
    r: RequestRow,
    body: DecideInput,
    today: string,
  ): Promise<string[]> {
    if (body.overrideReason) fieldError('overrideReason', 'a revisão de preço não tem impedimento');
    if (body.lines?.some((l) => l.approvedQuantity !== undefined)) {
      fieldError('lines', 'a revisão de preço não muda quantidades');
    }
    const effectiveOn = body.effectiveOn ?? today;
    const { rows: pr } = await tx.execute<{ ends_on: string }>(sql`
      select ends_on::text as ends_on from contracts.price_registrations where id = ${r.price_registration_id}`);
    if (effectiveOn < today) {
      fieldError('effectiveOn', 'o preço revisto vale para contratações futuras: hoje ou depois');
    }
    if (effectiveOn > pr[0]!.ends_on) {
      fieldError('effectiveOn', 'a data passa do fim da vigência da ata');
    }
    await this.lockItems(tx, r.id);
    const { rows: lines } = await tx.execute<{
      id: string;
      item_id: string;
      number: number;
      requested_unit_price: string;
      market_unit_price: string | null;
      current_price: string;
    }>(sql`
      select l.id, l.item_id, i.number, l.requested_unit_price::text,
        l.market_unit_price::text,
        contracts.pr_item_price_on(l.tenant_id, l.item_id, ${effectiveOn}::date)::text as current_price
      from contracts.price_registration_request_lines l
      join contracts.price_registration_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
      where l.request_id = ${r.id} order by l.position`);
    const approved = new Map(lines.map((l) => [l.id, l.requested_unit_price]));
    if (body.decision === 'autorizado_parcialmente') {
      if (!body.lines?.length) fieldError('lines', 'informe o preço aprovado de cada item');
      for (const l of body.lines) {
        if (!approved.has(l.lineId)) fieldError('lines', 'linha que não é deste pedido');
        if (l.approvedUnitPrice === undefined) {
          fieldError('lines', 'informe o preço aprovado de cada item');
        }
        approved.set(l.lineId, l.approvedUnitPrice);
      }
    } else if (body.lines?.length) {
      fieldError('lines', 'preços por item são da autorização parcial');
    }
    const warnings: string[] = [];
    let changed = 0;
    for (const l of lines) {
      const price = approved.get(l.id)!;
      if (units(price) < units(l.current_price) && !r.supplier_consent_on) {
        throw new ProblemException(
          'invalidState',
          `Item ${l.number}: redução de preço exige o aceite do fornecedor; sem ele, o fornecedor é liberado do compromisso (Decreto 11.462/2023, art. 26).`,
        );
      }
      if (units(price) > units(l.current_price)) {
        if (l.market_unit_price === null) {
          fieldError('lines', `item ${l.number}: aumento exige o preço de mercado pesquisado`);
        }
        if (units(price) > units(l.market_unit_price)) {
          fieldError('lines', `item ${l.number}: o preço aprovado não passa do preço de mercado`);
        }
      }
      await tx.execute(sql`
        update contracts.price_registration_request_lines
        set approved_unit_price = ${price}, updated_by = ${tenant.userId}
        where id = ${l.id}`);
      if (units(price) === units(l.current_price)) continue;
      changed += 1;
      await prGuard(
        tx.execute(sql`
          insert into contracts.price_registration_price_entries
            (tenant_id, price_registration_id, item_id, kind, unit_price, effective_on,
             request_id, reason, created_by)
          values (${tenant.tenantId}, ${r.price_registration_id}, ${l.item_id}, 'revisao', ${price},
            ${effectiveOn}, ${r.id}, ${`Revisão ${r.number}/${r.year}: de ${fmt(l.current_price)} para ${fmt(price)}`},
            ${tenant.userId})`),
      );
    }
    if (changed === 0) fieldError('lines', 'nenhum preço muda: recuse o pedido');
    await this.markAuthorized(tx, tenant, r, body, today, null);
    warnings.push(
      `Preço revisto a partir de ${brDate(effectiveOn)}. Contratos já assinados não mudam.`,
    );
    return warnings;
  }

  /**
   * Cancelamento do registro do fornecedor (arts. 28 e 29 do Decreto 11.462/2023): exige a
   * notificação (salvo pedido do próprio fornecedor). Tira o saldo disponível dos itens e muda a
   * situação deles e do fornecedor; com `keep_without_new_contracts`, suspende em vez de cancelar.
   */
  private async authorizeCancellation(
    tx: Transaction,
    tenant: TenantRequestContext,
    r: RequestRow,
    body: DecideInput,
    today: string,
  ): Promise<string[]> {
    if (body.decision === 'autorizado_parcialmente' || body.lines?.length) {
      fieldError('decision', 'o cancelamento é autorizado ou recusado por inteiro');
    }
    if (body.overrideReason) fieldError('overrideReason', 'o cancelamento não tem impedimento');
    if (!r.notice_on && r.cancellation_reason !== 'pedido_fornecedor') {
      throw new ProblemException(
        'invalidState',
        'Notifique o fornecedor antes de decidir: o cancelamento exige contraditório e ampla defesa.',
      );
    }
    const warnings: string[] = [];
    if (r.notice_on && !r.defense_on) {
      warnings.push('Decidido sem defesa registrada do fornecedor.');
    }
    await this.lockItems(tx, r.id);
    const { rows: lines } = await tx.execute<{ id: string; item_id: string }>(sql`
      select id, item_id from contracts.price_registration_request_lines
      where request_id = ${r.id} order by position`);
    const reason = `Cancelamento ${r.number}/${r.year}: ${PR_CANCELLATION_REASONS[r.cancellation_reason ?? 'outro']}`;
    const suspend = r.keep_without_new_contracts;
    let removed = 0;
    if (!suspend) {
      for (const l of lines) {
        const { rows: balances } = await tx.execute<{ party_id: string; available: string }>(sql`
          select party_id, available::text from contracts.price_registration_party_balances
          where item_id = ${l.item_id} and available > 0 order by party_id`);
        for (const b of balances) {
          removed += 1;
          await prGuard(
            tx.execute(sql`
              insert into contracts.price_registration_quantity_entries
                (tenant_id, price_registration_id, item_id, party_id, kind, quantity, effective_on,
                 request_id, request_line_id, reason, idempotency_key, created_by)
              values (${tenant.tenantId}, ${r.price_registration_id}, ${l.item_id}, ${b.party_id},
                'cancelamento', ${b.available}, ${today}, ${r.id}, ${l.id}, ${reason},
                ${`cancelamento:${l.id}:${b.party_id}`}, ${tenant.userId})`),
          );
        }
      }
    }
    const itemStatus = suspend ? 'suspenso' : 'cancelado';
    await tx.execute(sql`
      update contracts.price_registration_items
      set status = ${itemStatus}, status_reason = ${reason}, updated_by = ${tenant.userId}
      where id in (select item_id from contracts.price_registration_request_lines where request_id = ${r.id})`);
    // o fornecedor muda de situação quando todos os itens dele foram alcançados
    const { rows: left } = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from contracts.price_registration_items
      where registration_supplier_id = ${r.registration_supplier_id} and status = 'ativo'`);
    if (left[0]!.n === 0) {
      await tx.execute(sql`
        update contracts.price_registration_suppliers
        set status = ${suspend ? 'suspenso' : 'cancelado'}, status_reason = ${reason},
          updated_by = ${tenant.userId}
        where id = ${r.registration_supplier_id}`);
    }
    await this.markAuthorized(tx, tenant, r, body, today, null);
    warnings.push(
      suspend
        ? 'Registro mantido sem novas contratações: itens suspensos.'
        : `Registro cancelado: ${lines.length} item(ns) cancelado(s)${removed > 0 ? ' e saldo disponível retirado' : ''}.`,
    );
    return warnings;
  }

  /** Parte não participante de quem adere à ata do órgão (criada no primeiro pedido). */
  private async adherentParty(
    tx: Transaction,
    tenant: TenantRequestContext,
    pr: LockedRegistration,
    body: AccessionCreateInput,
  ): Promise<string> {
    if (!body.externalAgencyId && !body.organizationId) {
      fieldError('externalAgencyId', 'informe o órgão que pede a adesão');
    }
    if (body.externalAgencyId) {
      const { rows } = await tx.execute(sql`
        select 1 from contracts.external_agencies where id = ${body.externalAgencyId} and active`);
      if (rows.length === 0) fieldError('externalAgencyId', 'órgão externo inexistente ou inativo');
    }
    const who = body.externalAgencyId
      ? sql`external_agency_id = ${body.externalAgencyId}`
      : sql`organization_id = ${body.organizationId!}`;
    const { rows } = await tx.execute<{ id: string; kind: string }>(sql`
      select id, kind from contracts.price_registration_parties
      where price_registration_id = ${pr.id} and ${who}`);
    if (rows[0]) {
      if (rows[0].kind !== 'nao_participante') {
        fieldError(
          body.externalAgencyId ? 'externalAgencyId' : 'organizationId',
          'o órgão já é gerenciador ou participante da ata: contrata pela sua quantidade',
        );
      }
      return rows[0].id;
    }
    const { rows: created } = await prGuard(
      tx.execute<{ id: string }>(sql`
        insert into contracts.price_registration_parties
          (tenant_id, price_registration_id, kind, organization_id, external_agency_id, created_by, updated_by)
        values (${tenant.tenantId}, ${pr.id}, 'nao_participante', ${body.organizationId ?? null},
          ${body.externalAgencyId ?? null}, ${tenant.userId}, ${tenant.userId})
        returning id`),
    );
    return created[0]!.id;
  }

  private async assertLines(tx: Transaction, registrationId: string, lines: { itemId: string }[]) {
    const { rows } = await tx.execute<{ id: string; status: string; number: number }>(sql`
      select id, status, number from contracts.price_registration_items
      where price_registration_id = ${registrationId}
        and id = any(string_to_array(${lines.map((l) => l.itemId).join(',')}, ',')::uuid[])`);
    if (rows.length !== lines.length) fieldError('lines', 'item que não é desta ata');
    const inactive = rows.filter((r) => r.status !== 'ativo');
    if (inactive.length > 0) {
      fieldError(
        'lines',
        `item ${inactive.map((r) => r.number).join(', ')} suspenso ou cancelado: não recebe adesão`,
      );
    }
  }

  private async insertLines(
    tx: Transaction,
    tenant: TenantRequestContext,
    registrationId: string,
    requestId: string,
    partyId: string,
    lines: AccessionCreateInput['lines'],
  ) {
    for (const [i, l] of lines.entries()) {
      await prGuard(
        tx.execute(sql`
          insert into contracts.price_registration_request_lines
            (tenant_id, price_registration_id, request_id, position, item_id, party_id,
             requested_quantity, notes, created_by, updated_by)
          values (${tenant.tenantId}, ${registrationId}, ${requestId}, ${i + 1}, ${l.itemId},
            ${partyId}, ${l.requestedQuantity}, ${l.notes ?? null}, ${tenant.userId}, ${tenant.userId})`),
      );
    }
  }

  private async loadVisible(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<RequestRow> {
    const visible = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<RequestRow>(sql`
      ${REQUEST_SELECT} where r.id = ${id} and pr.deleted_at is null and ${visible}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Procedimento não encontrado.');
    return rows[0];
  }

  /** Trava ata e pedido e confere o alcance da permissão sobre a ata. */
  private async lockRequest(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
  ): Promise<RequestRow> {
    const r = await this.loadVisible(tx, tenant, id);
    await this.access.lockForWrite(tx, tenant, r.price_registration_id, permission);
    await tx.execute(
      sql`select 1 from contracts.price_registration_requests where id = ${id} for update`,
    );
    return this.loadVisible(tx, tenant, id);
  }

  private async toDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    r: RequestRow,
  ): Promise<PrRequestDetail> {
    const { rows: lines } = await tx.execute<{
      id: string;
      position: number;
      item_id: string;
      number: number;
      description: string;
      unit: string;
      requested_quantity: string | null;
      approved_quantity: string | null;
      registered_quantity: string;
      per_agency_limit: string | null;
      total_limit: string | null;
      total_used: string;
      party_used: string;
      notes: string | null;
      from_party_id: string | null;
      from_party_name: string | null;
      from_party_kind: PrPartyKind | null;
      from_party_consent_on: string | null;
      to_party_id: string | null;
      to_party_name: string | null;
      to_party_kind: PrPartyKind | null;
      current_unit_price: string;
      requested_unit_price: string | null;
      market_unit_price: string | null;
      approved_unit_price: string | null;
    }>(sql`
      select l.id, l.position, l.item_id, i.number, i.description, i.unit,
        l.requested_quantity::text, l.approved_quantity::text,
        al.registered_quantity::text, al.per_agency_limit::text, al.total_limit::text,
        al.accession_used::text as total_used,
        coalesce((select pb.distributed + pb.reserved from contracts.price_registration_party_balances pb
          where pb.item_id = i.id and pb.party_id = coalesce(l.party_id, ${r.party_id})), 0)::text as party_used,
        l.notes,
        fp.id as from_party_id, coalesce(fo.name, fea.name) as from_party_name, fp.kind as from_party_kind,
        l.from_party_consent_on::text as from_party_consent_on,
        tp.id as to_party_id, coalesce(tor.name, tea.name) as to_party_name, tp.kind as to_party_kind,
        contracts.pr_item_price_on(i.tenant_id, i.id, (now() at time zone 'America/Sao_Paulo')::date)::text
          as current_unit_price,
        l.requested_unit_price::text, l.market_unit_price::text, l.approved_unit_price::text
      from contracts.price_registration_request_lines l
      join contracts.price_registration_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
      join contracts.price_registration_accession_limits al on al.tenant_id = i.tenant_id and al.item_id = i.id
      left join contracts.price_registration_parties fp on fp.tenant_id = l.tenant_id and fp.id = l.from_party_id
      left join core.organizations fo on fo.tenant_id = fp.tenant_id and fo.id = fp.organization_id
      left join contracts.external_agencies fea on fea.tenant_id = fp.tenant_id and fea.id = fp.external_agency_id
      left join contracts.price_registration_parties tp on tp.tenant_id = l.tenant_id and tp.id = l.party_id
      left join core.organizations tor on tor.tenant_id = tp.tenant_id and tor.id = tp.organization_id
      left join contracts.external_agencies tea on tea.tenant_id = tp.tenant_id and tea.id = tp.external_agency_id
      where l.request_id = ${r.id}
      order by l.position`);
    const { rows: reserve } = await tx.execute<{ item_id: string; open_quantity: string }>(sql`
      select item_id, open_quantity::text
      from contracts.pr_request_open_reserve(${tenant.tenantId}::uuid, ${r.id}::uuid)`);
    const openByItem = new Map(reserve.map((x) => [x.item_id, x.open_quantity]));
    const { rows: steps } = await tx.execute<{
      id: string;
      step_code: PrWorkflowStep | null;
      action: string;
      opinion_kind: PrRequestDetail['steps'][number]['opinionKind'];
      from_status: PrRequestStatus | null;
      to_status: PrRequestStatus | null;
      text: string;
      actor: string | null;
      created_at: Date;
    }>(sql`
      select s.id, s.step_code, s.action, s.opinion_kind, s.from_status, s.to_status, s.text,
        u.full_name as actor, s.created_at
      from contracts.price_registration_request_steps s
      left join core.users u on u.id = s.created_by
      where s.request_id = ${r.id}
      order by s.created_at, s.id`);
    const workflow = r.workflow_template_id ? await templateSteps(tx, r.workflow_template_id) : [];
    const rule = await requestRule(tx, tenant.tenantId, r.price_registration_id, r.requested_on);
    const perms = await this.access.permissions(tx, tenant);
    const actions: PrRequestAction[] = [];
    const open = PR_REQUEST_OPEN.includes(r.status);
    const accession = ACCESSION_TRACKS.includes(r.track);
    if (perms.has(PR_REQUEST_CREATE)) {
      if (open) actions.push('encaminhar');
      if (open && r.status !== 'aguardando_decisao') {
        if (r.track !== 'cancelamento') actions.push('registrar_aceite');
        actions.push('enviar_decisao');
      }
      if (open && r.track === 'cancelamento') {
        actions.push('registrar_notificacao');
        if (r.notice_on) actions.push('registrar_defesa');
      }
      if (open || (accession && r.status === 'autorizada')) actions.push('cancelar');
      if (r.status === 'contratada') actions.push('encerrar');
    }
    if (perms.has(PR_REQUEST_REVIEW) && open) actions.push('manifestar');
    if (perms.has(PR_REQUEST_DECIDE)) {
      if (r.status === 'aguardando_decisao' && r.created_by !== tenant.userId)
        actions.push('decidir');
      if (accession && ['autorizada', 'contratada'].includes(r.status)) {
        actions.push('prorrogar_prazo');
      }
    }
    return {
      ...toSummary(r),
      statusReason: r.status_reason,
      party: r.party_id
        ? {
            id: r.party_id,
            name: r.party_name!,
            kind: r.party_kind as PrPartyKind,
            sphere: r.party_sphere,
          }
        : null,
      justification: r.justification,
      legalBasis: r.legal_basis,
      advantageJustification: r.advantage_justification,
      marketCompatibility: r.market_compatibility,
      managerConsentOn: r.manager_consent_on,
      supplierConsentOn: r.supplier_consent_on,
      impedimentList: r.impediments,
      overrideReason: r.override_reason,
      decision: r.decision,
      decisionBasis: r.decision_basis,
      decidedAt: iso(r.decided_at),
      authorizedOn: r.authorized_on,
      rule: rule
        ? { code: rule.code, name: rule.name, accessionContractDays: rule.accession_contract_days }
        : null,
      registrationSupplier: r.registration_supplier_id
        ? { id: r.registration_supplier_id, name: r.supplier_name!, status: r.supplier_status! }
        : null,
      cancellationReason: r.cancellation_reason,
      noticeOn: r.notice_on,
      defenseOn: r.defense_on,
      keepWithoutNewContracts: r.keep_without_new_contracts,
      workflow: workflow.map((w) => ({
        stepCode: w.stepCode,
        roleCode: w.roleCode,
        required: w.required,
      })),
      lines: lines.map((l) => ({
        id: l.id,
        position: l.position,
        item: { id: l.item_id, number: l.number, description: l.description, unit: l.unit },
        requestedQuantity: l.requested_quantity,
        approvedQuantity: l.approved_quantity,
        openReserve: openByItem.get(l.item_id) ?? null,
        limits: {
          registeredQuantity: l.registered_quantity,
          perAgencyLimit: l.per_agency_limit,
          perAgencyUsed: l.party_used,
          totalLimit: l.total_limit,
          totalUsed: l.total_used,
        },
        notes: l.notes,
        fromParty: l.from_party_id
          ? { id: l.from_party_id, name: l.from_party_name!, kind: l.from_party_kind! }
          : null,
        fromPartyConsentOn: l.from_party_consent_on,
        toParty: l.to_party_id
          ? { id: l.to_party_id, name: l.to_party_name!, kind: l.to_party_kind! }
          : null,
        currentUnitPrice: l.current_unit_price,
        requestedUnitPrice: l.requested_unit_price,
        marketUnitPrice: l.market_unit_price,
        approvedUnitPrice: l.approved_unit_price,
      })),
      steps: steps.map((s) => ({
        id: s.id,
        stepCode: s.step_code,
        action: s.action,
        opinionKind: s.opinion_kind,
        fromStatus: s.from_status,
        toStatus: s.to_status,
        text: s.text,
        actor: s.actor,
        createdAt: iso(s.created_at)!,
      })),
      availableActions: actions,
    };
  }
}
