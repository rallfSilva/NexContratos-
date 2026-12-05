import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  PR_REQUEST_OPEN,
  PR_REQUEST_STATUSES,
  accessionCreateSchema,
  prRequestActionSchema,
  prRequestListQuerySchema,
  prRequestUpdateSchema,
  type AccessionCreateInput,
  type PrAccessionLimit,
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
    r.created_at, r.created_by
  from contracts.price_registration_requests r
  join contracts.price_registrations pr on pr.tenant_id = r.tenant_id and pr.id = r.price_registration_id
  join core.tenants t on t.id = r.tenant_id
  left join contracts.price_registration_parties p on p.tenant_id = r.tenant_id and p.id = r.party_id
  left join core.organizations o on o.tenant_id = p.tenant_id and o.id = p.organization_id
  left join contracts.external_agencies ea on ea.tenant_id = p.tenant_id and ea.id = p.external_agency_id`;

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
  partyName: r.party_name,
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

const ACCESSION_TRACKS: PrRequestTrack[] = ['adesao_recebida', 'adesao_solicitada'];

interface Rule extends Record<string, unknown> {
  id: string;
  code: string;
  name: string;
  per_agency_limit_pct: string | null;
  total_limit_multiple: string | null;
  accession_contract_days: number | null;
  federal_blocked_from_subnational: boolean;
  municipal_requires_bidding: boolean;
}

/** Quantidades em décimos de milésimo (inteiros), sem erro de ponto flutuante. */
const units = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 10_000);
const fromUnits = (n: number) => (n / 10_000).toFixed(4);
const fmt = (v: string | number) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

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
      const steps = workflowId ? await this.templateSteps(tx, workflowId) : [];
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
      const impediments = await this.impediments(tx, tenant.tenantId, req.id);
      await tx.execute(sql`
        update contracts.price_registration_requests
        set impediments = ${JSON.stringify(impediments)}::jsonb where id = ${req.id}`);
      await this.step(tx, tenant, id, req.id, {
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
      const impediments = await this.impediments(tx, tenant.tenantId, id);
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
        if (!open || r.status === 'aguardando_decisao') notOpen();
        const steps = r.workflow_template_id
          ? await this.templateSteps(tx, r.workflow_template_id)
          : [];
        const target = steps.find((s) => s.stepCode === body.stepCode);
        if (!target) fieldError('stepCode', 'a etapa não faz parte do fluxo deste procedimento');
        if (body.stepCode === 'decisao') fieldError('stepCode', 'use "enviar para decisão"');
        const status = STEP_STATUS[body.stepCode] ?? 'em_instrucao';
        await set(sql`current_step = ${body.stepCode}, status = ${status},
          step_due_on = ${target.dueDays ? addDays(today, target.dueDays) : null}`);
        await this.step(tx, tenant, r.price_registration_id, r.id, {
          action: 'encaminhamento',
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
        await this.step(tx, tenant, r.price_registration_id, r.id, {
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
        const column =
          body.party === 'gerenciador' ? sql`manager_consent_on` : sql`supplier_consent_on`;
        const waiting =
          (body.party === 'gerenciador' && r.status === 'aguardando_gerenciador') ||
          (body.party === 'fornecedor' && r.status === 'aguardando_fornecedor');
        await set(sql`${column} = ${body.on}${waiting ? sql`, status = 'em_instrucao'` : sql``}`);
        await this.step(tx, tenant, r.price_registration_id, r.id, {
          action: 'manifestacao',
          stepCode: r.current_step,
          opinionKind: body.party,
          fromStatus: r.status,
          toStatus: waiting ? 'em_instrucao' : r.status,
          text: body.text,
        });
        return [];
      }
      case 'enviar_decisao': {
        if (!open || r.status === 'aguardando_decisao') notOpen();
        const warnings: string[] = [];
        if (!r.supplier_consent_on) {
          warnings.push('Falta o aceite do fornecedor: a adesão não pode ser autorizada sem ele.');
        }
        if (r.track === 'adesao_solicitada' && !r.manager_consent_on) {
          warnings.push(
            'Falta a anuência do gerenciador: a adesão não pode ser autorizada sem ela.',
          );
        }
        const steps = r.workflow_template_id
          ? await this.templateSteps(tx, r.workflow_template_id)
          : [];
        const target = steps.find((s) => s.stepCode === 'decisao');
        await set(sql`status = 'aguardando_decisao', current_step = 'decisao',
          step_due_on = ${target?.dueDays ? addDays(today, target.dueDays) : null}`);
        await this.step(tx, tenant, r.price_registration_id, r.id, {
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
        if (!['autorizada', 'contratada'].includes(r.status)) notOpen();
        const { rows } = await tx.execute<{ ends_on: string }>(sql`
          select ends_on::text as ends_on from contracts.price_registrations where id = ${r.price_registration_id}`);
        if (r.expires_on && body.expiresOn <= r.expires_on) {
          fieldError('expiresOn', 'a prorrogação precisa estender o prazo atual');
        }
        if (body.expiresOn > rows[0]!.ends_on) {
          fieldError('expiresOn', 'o prazo para contratar não passa do fim da vigência da ata');
        }
        await set(sql`expires_on = ${body.expiresOn}`);
        await this.step(tx, tenant, r.price_registration_id, r.id, {
          action: 'despacho',
          stepCode: r.current_step,
          text: `Prazo para contratar prorrogado até ${body.expiresOn}: ${body.text}`,
        });
        return [];
      }
      case 'cancelar': {
        if (!open && r.status !== 'autorizada') notOpen();
        if (r.status === 'autorizada') {
          await tx.execute(sql`select contracts.release_accession_reserve(
            ${tenant.tenantId}::uuid, ${r.id}::uuid, ${'Adesão cancelada: reserva liberada'},
            ${today}::date, ${tenant.userId}::uuid)`);
        }
        await set(sql`status = 'cancelada', status_reason = ${body.text}, current_step = null,
          step_due_on = null`);
        await this.step(tx, tenant, r.price_registration_id, r.id, {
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
        await this.step(tx, tenant, r.price_registration_id, r.id, {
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
   * Decisão da autoridade. Autorizar exige o aceite do fornecedor (e do gerenciador, na adesão
   * solicitada) e, havendo impedimento aparente, fundamentação. Os itens ficam travados durante o
   * cálculo: duas adesões simultâneas não passam juntas do limite.
   */
  private async decide(
    tx: Transaction,
    tenant: TenantRequestContext,
    r: RequestRow,
    body: Extract<PrRequestActionInput, { action: 'decidir' }>,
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
      await this.step(tx, tenant, r.price_registration_id, r.id, {
        action: 'decisao',
        stepCode: 'decisao',
        fromStatus: r.status,
        toStatus: 'recusada',
        text: body.text,
      });
      return [];
    }
    if (!r.supplier_consent_on) {
      throw new ProblemException(
        'invalidState',
        'A adesão só é autorizada depois do aceite do fornecedor (Decreto 11.462/2023, art. 31, § 1º).',
      );
    }
    if (r.track === 'adesao_solicitada' && !r.manager_consent_on) {
      throw new ProblemException(
        'invalidState',
        'A adesão só é autorizada com a anuência prévia do órgão gerenciador (art. 86, § 2º, III).',
      );
    }
    const { rows: lines } = await tx.execute<{
      id: string;
      item_id: string;
      requested_quantity: string;
    }>(sql`
      select id, item_id, requested_quantity::text from contracts.price_registration_request_lines
      where request_id = ${r.id} order by item_id`);
    // trava os itens em ordem fixa antes de calcular os limites
    await tx.execute(sql`
      select 1 from contracts.price_registration_items
      where id in (select item_id from contracts.price_registration_request_lines where request_id = ${r.id})
      order by id for update`);
    const approved = new Map(lines.map((l) => [l.id, l.requested_quantity]));
    if (body.decision === 'autorizado_parcialmente') {
      if (!body.lines?.length) fieldError('lines', 'informe a quantidade autorizada de cada item');
      for (const l of body.lines) {
        const requested = approved.get(l.lineId);
        if (requested === undefined) fieldError('lines', 'linha que não é deste pedido');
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
    const impediments = await this.impediments(tx, tenant.tenantId, r.id, true);
    if (impediments.length > 0 && !body.overrideReason) {
      throw new ProblemException(
        'invalidState',
        'Há impedimento aparente: fundamente a autorização (análise jurídica) ou recuse o pedido.',
        { errors: impediments.map((i) => ({ field: 'overrideReason', message: i.message })) },
      );
    }
    const rule = await this.rule(tx, tenant.tenantId, r.price_registration_id, r.requested_on);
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
    await tx.execute(sql`
      update contracts.price_registration_requests
      set status = 'autorizada', decision = ${body.decision}, decision_basis = ${body.text},
        override_reason = ${body.overrideReason ?? null},
        impediments = ${JSON.stringify(impediments)}::jsonb,
        decided_at = now(), decided_by = ${tenant.userId}, authorized_on = ${today},
        expires_on = ${expiresOn}, current_step = null, step_due_on = null,
        version = version + 1, updated_by = ${tenant.userId}
      where id = ${r.id}`);
    await this.step(tx, tenant, r.price_registration_id, r.id, {
      action: 'decisao',
      stepCode: 'decisao',
      fromStatus: r.status,
      toStatus: 'autorizada',
      text: body.overrideReason
        ? `${body.text}\n\nFundamentação: ${body.overrideReason}`
        : body.text,
    });
    return [
      `Reserva feita. Prazo para contratar: até ${expiresOn.split('-').reverse().join('/')}.`,
    ];
  }

  /**
   * Impedimentos aparentes do pedido de adesão: sem regra vigente, limite por órgão, limite total
   * e quem pode aderir. `useApproved` calcula com a quantidade autorizada (na decisão).
   */
  private async impediments(
    tx: Transaction,
    tenantId: string,
    requestId: string,
    useApproved = false,
  ): Promise<PrImpediment[]> {
    const { rows: base } = await tx.execute<{
      price_registration_id: string;
      requested_on: string;
      party_id: string;
      track: PrRequestTrack;
      role: string;
      procurement_origin: string;
      adherent_sphere: string | null;
      manager_sphere: string | null;
    }>(sql`
      select r.price_registration_id, r.requested_on::text as requested_on, r.party_id, r.track,
        pr.role, pr.procurement_origin,
        coalesce(ea.sphere, case when p.organization_id is not null then t.sphere end) as adherent_sphere,
        case when pr.role = 'gerenciador' then t.sphere else mea.sphere end as manager_sphere
      from contracts.price_registration_requests r
      join contracts.price_registrations pr on pr.tenant_id = r.tenant_id and pr.id = r.price_registration_id
      join core.tenants t on t.id = r.tenant_id
      join contracts.price_registration_parties p on p.tenant_id = r.tenant_id and p.id = r.party_id
      left join contracts.external_agencies ea on ea.tenant_id = p.tenant_id and ea.id = p.external_agency_id
      left join contracts.external_agencies mea on mea.tenant_id = pr.tenant_id and mea.id = pr.manager_agency_id
      where r.id = ${requestId}`);
    const b = base[0]!;
    if (!ACCESSION_TRACKS.includes(b.track)) return [];
    const rule = await this.rule(tx, tenantId, b.price_registration_id, b.requested_on);
    if (!rule) {
      return [
        {
          code: 'sem_regra',
          message:
            'Sem regra de adesão vigente para o regulamento e a data do pedido: exige análise.',
        },
      ];
    }
    const list: PrImpediment[] = [];
    if (
      rule.federal_blocked_from_subnational &&
      b.adherent_sphere === 'federal' &&
      b.manager_sphere !== 'federal'
    ) {
      list.push({
        code: 'esfera_federal',
        message:
          'Órgão federal não adere a ata de órgão estadual, distrital ou municipal (art. 86, § 8º).',
      });
    }
    if (
      rule.municipal_requires_bidding &&
      b.adherent_sphere === 'municipal' &&
      b.manager_sphere === 'municipal' &&
      b.procurement_origin !== 'licitacao'
    ) {
      list.push({
        code: 'municipal_sem_licitacao',
        message:
          'Município só adere a ata de outro município quando ela vem de licitação (art. 86, § 3º, II).',
      });
    }
    const { rows } = await tx.execute<{
      number: number;
      quantity: string;
      registered_quantity: string;
      party_used: string;
      total_used: string;
    }>(sql`
      select i.number,
        ${useApproved ? sql`coalesce(l.approved_quantity, 0)` : sql`coalesce(l.requested_quantity, 0)`}::text as quantity,
        i.registered_quantity::text as registered_quantity,
        coalesce((select pb.distributed + pb.reserved from contracts.price_registration_party_balances pb
          where pb.item_id = i.id and pb.party_id = ${b.party_id}), 0)::text as party_used,
        ib.accession_used::text as total_used
      from contracts.price_registration_request_lines l
      join contracts.price_registration_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
      join contracts.price_registration_item_balances ib on ib.tenant_id = i.tenant_id and ib.item_id = i.id
      where l.request_id = ${requestId}
      order by i.number`);
    for (const x of rows) {
      const q = units(x.quantity);
      if (q === 0) continue;
      if (rule.per_agency_limit_pct !== null) {
        const limit = Math.round(
          (units(x.registered_quantity) * Number(rule.per_agency_limit_pct)) / 100,
        );
        const after = units(x.party_used) + q;
        if (after > limit) {
          list.push({
            code: 'limite_orgao',
            itemNumber: x.number,
            message: `Item ${x.number}: o órgão chegaria a ${fmt(fromUnits(after))}, acima do limite de ${fmt(fromUnits(limit))} (${fmt(rule.per_agency_limit_pct)}% da quantidade registrada, art. 86, § 4º).`,
          });
        }
      }
      if (rule.total_limit_multiple !== null) {
        const limit = Math.round(units(x.registered_quantity) * Number(rule.total_limit_multiple));
        const after = units(x.total_used) + q;
        if (after > limit) {
          list.push({
            code: 'limite_total',
            itemNumber: x.number,
            message: `Item ${x.number}: as adesões somariam ${fmt(fromUnits(after))}, acima do limite total de ${fmt(fromUnits(limit))} (${fmt(rule.total_limit_multiple)} vezes a quantidade registrada, art. 86, § 5º).`,
          });
        }
      }
    }
    return list;
  }

  private async rule(
    tx: Transaction,
    tenantId: string,
    registrationId: string,
    on: string,
  ): Promise<Rule | null> {
    const { rows } = await tx.execute<Rule>(sql`
      select r.id, r.code, r.name, r.per_agency_limit_pct::text as per_agency_limit_pct,
        r.total_limit_multiple::text as total_limit_multiple, r.accession_contract_days,
        r.federal_blocked_from_subnational, r.municipal_requires_bidding
      from contracts.price_registrations pr,
        lateral contracts.pr_rule_for(${tenantId}::uuid, pr.regulation, ${on}::date) r
      where pr.id = ${registrationId}`);
    return rows[0] ?? null;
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

  private async templateSteps(tx: Transaction, templateId: string) {
    const { rows } = await tx.execute<{
      stepCode: PrWorkflowStep;
      roleCode: string | null;
      dueDays: number | null;
      required: boolean;
    }>(sql`
      select step_code as "stepCode", role_code as "roleCode", due_days as "dueDays", required
      from contracts.change_workflow_steps where template_id = ${templateId} order by position`);
    return rows;
  }

  private async step(
    tx: Transaction,
    tenant: TenantRequestContext,
    registrationId: string,
    requestId: string,
    s: {
      action: string;
      stepCode?: PrWorkflowStep | null;
      opinionKind?: string;
      fromStatus?: PrRequestStatus;
      toStatus?: PrRequestStatus;
      roleCode?: string | null;
      dueOn?: string | null;
      text: string;
    },
  ) {
    await prGuard(
      tx.execute(sql`
        insert into contracts.price_registration_request_steps
          (tenant_id, price_registration_id, request_id, step_code, action, opinion_kind,
           from_status, to_status, assigned_role_code, due_on, text, created_by)
        values (${tenant.tenantId}, ${registrationId}, ${requestId}, ${s.stepCode ?? null}, ${s.action},
          ${s.opinionKind ?? null}, ${s.fromStatus ?? null}, ${s.toStatus ?? null},
          ${s.roleCode ?? null}, ${s.dueOn ?? null}, ${s.text}, ${tenant.userId})`),
    );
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
    }>(sql`
      select l.id, l.position, l.item_id, i.number, i.description, i.unit,
        l.requested_quantity::text, l.approved_quantity::text,
        al.registered_quantity::text, al.per_agency_limit::text, al.total_limit::text,
        al.accession_used::text as total_used,
        coalesce((select pb.distributed + pb.reserved from contracts.price_registration_party_balances pb
          where pb.item_id = i.id and pb.party_id = ${r.party_id}), 0)::text as party_used,
        l.notes
      from contracts.price_registration_request_lines l
      join contracts.price_registration_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
      join contracts.price_registration_accession_limits al on al.tenant_id = i.tenant_id and al.item_id = i.id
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
    const workflow = r.workflow_template_id
      ? await this.templateSteps(tx, r.workflow_template_id)
      : [];
    const rule = await this.rule(tx, tenant.tenantId, r.price_registration_id, r.requested_on);
    const perms = await this.access.permissions(tx, tenant);
    const actions: PrRequestAction[] = [];
    const open = PR_REQUEST_OPEN.includes(r.status);
    if (perms.has(PR_REQUEST_CREATE)) {
      if (open && r.status !== 'aguardando_decisao') {
        actions.push('encaminhar', 'registrar_aceite', 'enviar_decisao');
      }
      if (open || r.status === 'autorizada') actions.push('cancelar');
      if (r.status === 'contratada') actions.push('encerrar');
    }
    if (perms.has(PR_REQUEST_REVIEW) && open) actions.push('manifestar');
    if (perms.has(PR_REQUEST_DECIDE)) {
      if (r.status === 'aguardando_decisao' && r.created_by !== tenant.userId)
        actions.push('decidir');
      if (['autorizada', 'contratada'].includes(r.status)) actions.push('prorrogar_prazo');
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
