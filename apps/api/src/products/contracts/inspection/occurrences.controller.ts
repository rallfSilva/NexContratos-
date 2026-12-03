import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  OCCURRENCE_SEVERITIES,
  OCCURRENCE_TYPES,
  occurrenceCreateSchema,
  occurrenceListQuerySchema,
  occurrenceStatusSchema,
  occurrenceUpdateSchema,
  reasonBodySchema,
  type OccurrenceCategory,
  type OccurrenceDetail,
  type OccurrenceSeverity,
  type OccurrenceStatus,
  type OccurrenceSummary,
  type OccurrenceType,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { listCommunications } from './communications.queries';
import { listCorrectiveActions } from './corrective-actions.queries';
import { listEvidences } from './evidences';
import { IdempotencyService } from './idempotency.service';
import { iso, recordHistory } from './record-history';
import { assertActiveMembership, guardRecord } from './shared';

const READ = 'contracts:inspection:read';
const CREATE = 'contracts:occurrence:create';
const CLOSE = 'contracts:occurrence:close';

/** Ocorrência que ainda pede tratamento. */
const OPEN_STATUSES = [
  'aberta',
  'em_analise',
  'aguardando_manifestacao',
  'em_tratamento',
  'reaberta',
];

/** Evento do outbox que avisa na hora o gestor e os fiscais de uma ocorrência crítica. */
export const CRITICAL_OCCURRENCE_EVENT = 'contracts.occurrence.critical_registered';

interface OccurrenceRow extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  type: OccurrenceType;
  category: OccurrenceCategory;
  severity: OccurrenceSeverity;
  status: OccurrenceStatus;
  description: string;
  identified_on: string;
  due_on: string | null;
  overdue: boolean;
  handler_membership_id: string | null;
  handler_name: string | null;
  inspection_id: string | null;
  inspection_number: number | null;
  inspection_year: number | null;
}

const COLUMNS = sql`
  o.id, o.number, o.year, o.contract_id, c.number as contract_number, s.name as supplier_name,
  o.type, o.category, o.severity, o.status, o.description, o.identified_on::text as identified_on,
  o.due_on::text as due_on, o.handler_membership_id, hu.full_name as handler_name,
  o.inspection_id, i.number as inspection_number, i.year as inspection_year,
  (o.due_on is not null and o.due_on < (now() at time zone 'America/Sao_Paulo')::date
    and o.status in ('aberta', 'em_analise', 'aguardando_manifestacao', 'em_tratamento',
      'reaberta')) as overdue`;

const JOINS = sql`
  from contracts.contract_occurrences o
  join contracts.contracts c on c.tenant_id = o.tenant_id and c.id = o.contract_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  left join core.memberships hm on hm.tenant_id = o.tenant_id and hm.id = o.handler_membership_id
  left join core.users hu on hu.id = hm.user_id
  left join contracts.inspections i on i.tenant_id = o.tenant_id and i.id = o.inspection_id`;

const toSummary = (r: OccurrenceRow): OccurrenceSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  type: r.type,
  category: r.category,
  severity: r.severity,
  status: r.status,
  description: r.description,
  identifiedOn: r.identified_on,
  dueOn: r.due_on,
  overdue: r.overdue,
  handler:
    r.handler_membership_id && r.handler_name
      ? { membershipId: r.handler_membership_id, name: r.handler_name }
      : null,
  inspection:
    r.inspection_id && r.inspection_number !== null && r.inspection_year !== null
      ? { id: r.inspection_id, number: r.inspection_number, year: r.inspection_year }
      : null,
});

const label = (r: { number: number; year: number }) => `${r.number}/${r.year}`;

/**
 * Ocorrências e não conformidades da execução (fase 05). Registradas por gestor ou fiscal
 * designado, avulsas ou a partir de uma inspeção ou resposta do checklist. O texto original
 * nunca muda: corrige-se com uma nova ocorrência que aponta a anterior. Mudar a gravidade exige
 * justificativa; encerrar, cancelar e reabrir são atos do gestor, sempre com motivo.
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class OccurrencesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly idempotency: IdempotencyService,
    private readonly outbox: OutboxService,
  ) {}

  @Get('occurrences')
  @RequirePermission(READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: OccurrenceSummary[] }> {
    const q = parseQuery(occurrenceListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`o.contract_id = ${q.contractId}`);
      if (q.inspectionId) where.push(sql`o.inspection_id = ${q.inspectionId}`);
      if (q.status) where.push(sql`o.status = ${q.status}`);
      if (q.severity) where.push(sql`o.severity = ${q.severity}`);
      if (q.open === 'true')
        where.push(
          sql`o.status in (${sql.join(
            OPEN_STATUSES.map((s) => sql`${s}`),
            sql`, `,
          )})`,
        );
      const { rows } = await tx.execute<OccurrenceRow>(sql`
        select ${COLUMNS} ${JOINS}
        where ${sql.join(where, sql` and `)}
        order by o.identified_on desc, o.year desc, o.number desc
        limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('occurrences/:id')
  @RequirePermission(READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OccurrenceDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Registra a ocorrência no contrato (aceita Idempotency-Key, para o registro em campo). */
  @Post('contracts/:id/occurrences')
  @RequirePermission(CREATE)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ) {
    const body = parseBody(occurrenceCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `occurrence:${contractId}`, body, async () => {
        const contract = await this.access.lockForInspection(tx, tenant, contractId, CREATE);
        if (contract.status === 'cancelled') {
          throw new ProblemException('invalidState', 'Contrato cancelado não recebe ocorrências.');
        }
        if (body.handlerMembershipId) {
          await assertActiveMembership(tx, body.handlerMembershipId, 'handlerMembershipId');
        }
        if (body.dueOn && body.dueOn < body.identifiedOn) {
          fieldError('dueOn', 'o prazo não pode ser antes da identificação');
        }
        const responseId = await this.checklistResponse(
          tx,
          body.inspectionId,
          body.checklistItemId,
        );
        if (body.correctsId) {
          const { rows } = await tx.execute(sql`
            select 1 from contracts.contract_occurrences
            where id = ${body.correctsId} and contract_id = ${contractId}`);
          if (!rows[0]) fieldError('correctsId', 'ocorrência deste contrato não encontrada');
        }
        if (body.inspectionId) {
          const { rows } = await tx.execute(sql`
            select 1 from contracts.inspections
            where id = ${body.inspectionId} and contract_id = ${contractId}`);
          if (!rows[0]) fieldError('inspectionId', 'inspeção deste contrato não encontrada');
        }
        if (body.contractItemId) {
          const { rows } = await tx.execute(sql`
            select 1 from contracts.contract_items
            where id = ${body.contractItemId} and contract_id = ${contractId}`);
          if (!rows[0]) fieldError('contractItemId', 'item deste contrato não encontrado');
        }
        const { rows } = await tx.execute<{ id: string; number: number; year: number }>(sql`
          insert into contracts.contract_occurrences
            (tenant_id, contract_id, contract_item_id, inspection_id, checklist_response_id,
             corrects_id, type, category, description, identified_on, location, severity,
             recommended_actions, handler_membership_id, due_on, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.contractItemId ?? null},
            ${body.inspectionId ?? null}, ${responseId}, ${body.correctsId ?? null}, ${body.type},
            ${body.category}, ${body.description}, ${body.identifiedOn}, ${body.location ?? null},
            ${body.severity}, ${body.recommendedActions ?? null},
            ${body.handlerMembershipId ?? null}, ${body.dueOn ?? null}, ${tenant.userId},
            ${tenant.userId})
          returning id, number, year`);
        const created = rows[0]!;
        await this.audit.record(tx, tenant, {
          action: 'occurrence.registered',
          entityType: 'contract_occurrence',
          entityId: created.id,
          after: { contractId, ...body },
        });
        await this.timeline.record(
          tx,
          tenant,
          contractId,
          'occurrence_registered',
          `${OCCURRENCE_TYPES[body.type]} ${label(created)} registrada (gravidade ${OCCURRENCE_SEVERITIES[body.severity].toLowerCase()})${body.correctsId ? ', corrigindo registro anterior' : ''}`,
          { occurrenceId: created.id, severity: body.severity },
        );
        if (body.severity === 'critica') {
          await this.outbox.publish(tx, tenant, CRITICAL_OCCURRENCE_EVENT, {
            occurrenceId: created.id,
            contractId,
          });
        }
        return { id: created.id, number: created.number, year: created.year };
      }),
    );
  }

  /** Altera classificação, prazo e responsável; a gravidade só muda com justificativa. */
  @Patch('occurrences/:id')
  @RequirePermission(CREATE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(occurrenceUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const occ = await this.loadForWrite(tx, tenant, id, CREATE);
      if (!OPEN_STATUSES.includes(occ.status)) {
        throw new ProblemException(
          'invalidState',
          'Ocorrência resolvida, encerrada ou cancelada não muda; reabra se for preciso.',
        );
      }
      if (body.severity && body.severity !== occ.severity && !body.reason) {
        fieldError('reason', 'justifique a mudança de gravidade');
      }
      if (body.handlerMembershipId) {
        await assertActiveMembership(tx, body.handlerMembershipId, 'handlerMembershipId');
      }
      if (body.contractItemId) {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.contract_items
          where id = ${body.contractItemId} and contract_id = ${occ.contract_id}`);
        if (!rows[0]) fieldError('contractItemId', 'item deste contrato não encontrado');
      }
      const fields: [string, unknown][] = [
        ['category', body.category],
        ['severity', body.severity],
        ['location', body.location],
        ['recommended_actions', body.recommendedActions],
        ['handler_membership_id', body.handlerMembershipId],
        ['due_on', body.dueOn],
        ['contract_item_id', body.contractItemId],
        ['status_reason', body.reason],
      ];
      const set = fields
        .filter(([, v]) => v !== undefined)
        .map(([c, v]) => sql`${sql.raw(c)} = ${v as string | null}`);
      await guardRecord(
        tx.execute(sql`
          update contracts.contract_occurrences set ${sql.join(set, sql`, `)},
            updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'occurrence.updated',
        entityType: 'contract_occurrence',
        entityId: id,
        reason: body.reason,
        before: { severity: occ.severity },
        after: body,
      });
      if (body.severity === 'critica' && occ.severity !== 'critica') {
        await this.outbox.publish(tx, tenant, CRITICAL_OCCURRENCE_EVENT, {
          occurrenceId: id,
          contractId: occ.contract_id,
        });
      }
      return { id };
    });
  }

  /** Andamento do tratamento: em análise, aguardando manifestação, em tratamento, resolvida. */
  @Post('occurrences/:id/status')
  @RequirePermission(CREATE)
  move(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(occurrenceStatusSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const occ = await this.loadForWrite(tx, tenant, id, CREATE);
      if (occ.status === body.status) return { id, status: occ.status };
      await guardRecord(
        tx.execute(sql`
          update contracts.contract_occurrences
          set status = ${body.status}, status_reason = coalesce(${body.reason ?? null}, status_reason),
            updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'occurrence.status_changed',
        entityType: 'contract_occurrence',
        entityId: id,
        reason: body.reason ?? undefined,
        before: { status: occ.status },
        after: { status: body.status },
      });
      return { id, status: body.status };
    });
  }

  @Post('occurrences/:id/close')
  @RequirePermission(CLOSE)
  close(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    return this.decide(tenant, id, raw, 'encerrada');
  }

  @Post('occurrences/:id/cancel')
  @RequirePermission(CLOSE)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    return this.decide(tenant, id, raw, 'cancelada');
  }

  @Post('occurrences/:id/reopen')
  @RequirePermission(CLOSE)
  reopen(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    return this.decide(tenant, id, raw, 'reaberta');
  }

  // -----------------------------------------------------------------------------------------

  /** Encerrar, cancelar e reabrir: ato do gestor designado, sempre com motivo. */
  private decide(
    tenant: TenantRequestContext,
    id: string,
    raw: unknown,
    to: 'encerrada' | 'cancelada' | 'reaberta',
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const occ = await this.loadForWrite(tx, tenant, id, CLOSE, { managerOnly: true });
      if (to === 'encerrada' || to === 'cancelada') {
        if (!OPEN_STATUSES.includes(occ.status) && occ.status !== 'resolvida') {
          throw new ProblemException(
            'invalidState',
            'A ocorrência já está encerrada ou cancelada.',
          );
        }
        if (to === 'cancelada' && occ.status === 'resolvida') {
          throw new ProblemException(
            'invalidState',
            'Ocorrência resolvida é encerrada ou reaberta, não cancelada.',
          );
        }
        if (to === 'encerrada') {
          const { rows } = await tx.execute<{ n: string }>(sql`
            select count(*) as n from contracts.corrective_actions
            where occurrence_id = ${id} and status in ('pendente', 'em_andamento')`);
          if (Number(rows[0]!.n) > 0) {
            throw new ProblemException(
              'invalidState',
              'Há providências pendentes nesta ocorrência: conclua ou cancele antes de encerrar.',
            );
          }
        }
      } else if (!['resolvida', 'encerrada'].includes(occ.status)) {
        throw new ProblemException(
          'invalidState',
          'Só ocorrência resolvida ou encerrada é reaberta.',
        );
      }
      const closing = to !== 'reaberta';
      await guardRecord(
        tx.execute(sql`
          update contracts.contract_occurrences
          set status = ${to}, status_reason = ${body.reason},
            closed_at = ${closing ? sql`now()` : sql`null`},
            closed_by = ${closing ? tenant.userId : null}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: `occurrence.${to === 'encerrada' ? 'closed' : to === 'cancelada' ? 'cancelled' : 'reopened'}`,
        entityType: 'contract_occurrence',
        entityId: id,
        reason: body.reason,
        before: { status: occ.status },
        after: { status: to },
      });
      if (closing) {
        await this.timeline.record(
          tx,
          tenant,
          occ.contract_id,
          'occurrence_closed',
          `${OCCURRENCE_TYPES[occ.type]} ${label(occ)} ${to === 'encerrada' ? 'encerrada' : 'cancelada'}: ${body.reason}`,
          { occurrenceId: id, status: to },
        );
      }
      return { id, status: to };
    });
  }

  private async checklistResponse(
    tx: Transaction,
    inspectionId: string | null | undefined,
    itemId: string | null | undefined,
  ): Promise<string | null> {
    if (!itemId) return null;
    const { rows } = await tx.execute<{ id: string }>(sql`
      select id from contracts.inspection_checklist_responses
      where inspection_id = ${inspectionId ?? null} and template_item_id = ${itemId}`);
    if (!rows[0]) fieldError('checklistItemId', 'resposta do checklist não encontrada');
    return rows[0].id;
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<OccurrenceRow>(sql`
      select ${COLUMNS} ${JOINS}
      where o.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Ocorrência não encontrada.');
    return rows[0];
  }

  private async loadForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
    opts: { managerOnly?: boolean } = {},
  ) {
    const occ = await this.loadVisible(tx, tenant, id);
    await this.access.lockForInspection(tx, tenant, occ.contract_id, permission, opts);
    await tx.execute(sql`select 1 from contracts.contract_occurrences where id = ${id} for update`);
    return this.loadVisible(tx, tenant, id);
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<OccurrenceDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows } = await tx.execute<{
      location: string | null;
      recommended_actions: string | null;
      contract_item_id: string | null;
      item_description: string | null;
      checklist_item_id: string | null;
      corrects_id: string | null;
      corrects_number: number | null;
      corrects_year: number | null;
      status_reason: string | null;
      closed_at: Date | null;
      closed_by_name: string | null;
      created_at: Date;
      created_by_name: string;
      version: number;
    }>(sql`
      select o.location, o.recommended_actions, o.contract_item_id,
        ci.description as item_description, rs.template_item_id as checklist_item_id,
        o.corrects_id, co.number as corrects_number, co.year as corrects_year, o.status_reason,
        o.closed_at, cb.full_name as closed_by_name, o.created_at,
        cu.full_name as created_by_name, o.version
      from contracts.contract_occurrences o
      left join contracts.contract_items ci on ci.tenant_id = o.tenant_id and ci.id = o.contract_item_id
      left join contracts.inspection_checklist_responses rs
        on rs.tenant_id = o.tenant_id and rs.id = o.checklist_response_id
      left join contracts.contract_occurrences co on co.tenant_id = o.tenant_id and co.id = o.corrects_id
      left join core.users cb on cb.id = o.closed_by
      left join core.users cu on cu.id = o.created_by
      where o.id = ${id}`);
    const d = rows[0]!;
    const { rows: correctedBy } = await tx.execute<{ id: string; number: number; year: number }>(
      sql`select id, number, year from contracts.contract_occurrences
          where corrects_id = ${id} order by created_at`,
    );
    return {
      ...toSummary(r),
      location: d.location,
      recommendedActions: d.recommended_actions,
      contractItem:
        d.contract_item_id && d.item_description
          ? { id: d.contract_item_id, description: d.item_description }
          : null,
      checklistItemId: d.checklist_item_id,
      corrects:
        d.corrects_id && d.corrects_number !== null && d.corrects_year !== null
          ? { id: d.corrects_id, number: d.corrects_number, year: d.corrects_year }
          : null,
      correctedBy,
      statusReason: d.status_reason,
      closedAt: iso(d.closed_at),
      closedBy: d.closed_by_name,
      createdAt: new Date(d.created_at).toISOString(),
      createdBy: d.created_by_name,
      version: d.version,
      correctiveActions: await listCorrectiveActions(tx, sql`a.occurrence_id = ${id}`),
      communications: await listCommunications(tx, sql`m.occurrence_id = ${id}`),
      evidences: await listEvidences(tx, sql`e.occurrence_id = ${id}`),
      myDesignationRoles: await this.access.designationRoles(tx, tenant, r.contract_id),
      history: await recordHistory(tx, [id]),
    };
  }
}
