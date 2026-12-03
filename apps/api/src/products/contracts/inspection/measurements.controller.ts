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
  measurementCreateSchema,
  measurementDecisionSchema,
  measurementListQuerySchema,
  measurementRegisterSchema,
  measurementUpdateSchema,
  reasonBodySchema,
  type MeasurementDetail,
  type MeasurementItemInput,
  type MeasurementStatus,
  type MeasurementSummary,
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
import { ContractAccess } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { listEvidences } from './evidences';
import { IdempotencyService } from './idempotency.service';
import { iso, recordHistory } from './record-history';
import { guardRecord } from './shared';

const READ = 'contracts:inspection:read';
const CREATE = 'contracts:measurement:create';
const ATTEST = 'contracts:measurement:attest';

interface MeasurementRow extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  period_start: string;
  period_end: string;
  status: MeasurementStatus;
  item_count: number;
  registered_at: Date | null;
  registered_by: string | null;
  decided_at: Date | null;
}

const SELECT = sql`
  select m.id, m.number, m.year, m.contract_id, c.number as contract_number,
    s.name as supplier_name, m.period_start::text as period_start,
    m.period_end::text as period_end, m.status, m.registered_at, m.registered_by, m.decided_at,
    (select count(*)::int from contracts.measurement_items mi where mi.measurement_id = m.id)
      as item_count
  from contracts.contract_measurements m
  join contracts.contracts c on c.tenant_id = m.tenant_id and c.id = m.contract_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id`;

const toSummary = (r: MeasurementRow): MeasurementSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  periodStart: r.period_start,
  periodEnd: r.period_end,
  status: r.status,
  itemCount: r.item_count,
  registeredAt: iso(r.registered_at),
  decidedAt: iso(r.decided_at),
});

const label = (r: { number: number; year: number }) => `${r.number}/${r.year}`;
const br = (d: string) => d.split('-').reverse().join('/');

/**
 * Medição preparatória (fase 05). O fiscal designado elabora a medição do período (itens com
 * quantidade informada, aceita e recusada), registra com manifestação técnica e o gestor
 * designado atesta ou devolve, com manifestação. Quem registrou não atesta. Atestada não muda.
 * Não altera o saldo executado do contrato: é a base para a liquidação, que é outro ato.
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class MeasurementsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly idempotency: IdempotencyService,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  @Get('measurements')
  @RequirePermission(READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: MeasurementSummary[] }> {
    const q = parseQuery(measurementListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`m.contract_id = ${q.contractId}`);
      if (q.status) where.push(sql`m.status = ${q.status}`);
      const { rows } = await tx.execute<MeasurementRow>(sql`
        ${SELECT}
        where ${sql.join(where, sql` and `)}
        order by m.period_start desc, m.year desc, m.number desc
        limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('measurements/:id')
  @RequirePermission(READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MeasurementDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  @Post('contracts/:id/measurements')
  @RequirePermission(CREATE)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ) {
    const body = parseBody(measurementCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `measurement:${contractId}`, body, async () => {
        const contract = await this.access.lockForInspection(tx, tenant, contractId, CREATE);
        if (!['active', 'suspended', 'closed'].includes(contract.status)) {
          throw new ProblemException(
            'invalidState',
            'Medições são registradas em contratos em execução ou encerrados.',
          );
        }
        if (body.inspectionId) await this.assertInspection(tx, contractId, body.inspectionId);
        await this.assertItems(tx, contractId, body.items);
        const { rows } = await tx.execute<{ id: string; number: number; year: number }>(sql`
          insert into contracts.contract_measurements
            (tenant_id, contract_id, inspection_id, period_start, period_end, notes,
             pending_issues, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.inspectionId ?? null},
            ${body.periodStart}, ${body.periodEnd}, ${body.notes ?? null},
            ${body.pendingIssues ?? null}, ${tenant.userId}, ${tenant.userId})
          returning id, number, year`);
        const created = rows[0]!;
        await this.insertItems(tx, tenant, created.id, body.items);
        await this.audit.record(tx, tenant, {
          action: 'measurement.created',
          entityType: 'contract_measurement',
          entityId: created.id,
          after: { contractId, ...body },
        });
        return { id: created.id, number: created.number, year: created.year };
      }),
    );
  }

  /** Edita a medição em elaboração ou devolvida (os itens, se enviados, substituem os atuais). */
  @Patch('measurements/:id')
  @RequirePermission(CREATE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(measurementUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, CREATE);
      if (!['rascunho', 'devolvida'].includes(m.status)) {
        throw new ProblemException(
          'invalidState',
          'Só a medição em elaboração ou devolvida é editada.',
        );
      }
      const start = body.periodStart ?? m.period_start;
      const end = body.periodEnd ?? m.period_end;
      if (end < start) fieldError('periodEnd', 'o fim do período não pode ser antes do início');
      if (body.inspectionId) await this.assertInspection(tx, m.contract_id, body.inspectionId);
      if (body.items) await this.assertItems(tx, m.contract_id, body.items);
      const fields: [string, unknown][] = [
        ['period_start', body.periodStart],
        ['period_end', body.periodEnd],
        ['inspection_id', body.inspectionId],
        ['notes', body.notes],
        ['pending_issues', body.pendingIssues],
      ];
      const set = fields
        .filter(([, v]) => v !== undefined)
        .map(([c, v]) => sql`${sql.raw(c)} = ${v as string | null}`);
      if (set.length > 0) {
        await tx.execute(sql`
          update contracts.contract_measurements set ${sql.join(set, sql`, `)},
            updated_by = ${tenant.userId}
          where id = ${id}`);
      }
      if (body.items) {
        await tx.execute(sql`delete from contracts.measurement_items where measurement_id = ${id}`);
        await this.insertItems(tx, tenant, id, body.items);
      }
      await this.audit.record(tx, tenant, {
        action: 'measurement.updated',
        entityType: 'contract_measurement',
        entityId: id,
        after: body,
      });
      return { id };
    });
  }

  /** Registra a medição com a manifestação técnica do fiscal; vai para o ateste do gestor. */
  @Post('measurements/:id/register')
  @RequirePermission(CREATE)
  register(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(measurementRegisterSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, CREATE);
      if (!['rascunho', 'devolvida'].includes(m.status)) {
        throw new ProblemException(
          'invalidState',
          'Só a medição em elaboração ou devolvida é registrada.',
        );
      }
      if (m.item_count === 0) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'items', message: 'inclua ao menos um item medido' }],
        });
      }
      if (m.status === 'devolvida') {
        await tx.execute(sql`
          update contracts.contract_measurements set status = 'rascunho',
            updated_by = ${tenant.userId}
          where id = ${id}`);
      }
      await tx.execute(sql`
        update contracts.contract_measurements
        set status = 'registrada', technical_opinion = ${body.technicalOpinion},
          registered_at = now(), registered_by = ${tenant.userId}, decision_opinion = null,
          decided_at = null, decided_by = null, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'measurement.registered',
        entityType: 'contract_measurement',
        entityId: id,
        after: body,
      });
      await this.timeline.record(
        tx,
        tenant,
        m.contract_id,
        'measurement_registered',
        `Medição ${label(m)} registrada (${br(m.period_start)} a ${br(m.period_end)}), aguardando ateste`,
        { measurementId: id },
      );
      return { id, status: 'registrada' };
    });
  }

  /** O gestor designado atesta ou devolve, com manifestação; quem registrou não atesta. */
  @Post('measurements/:id/decision')
  @RequirePermission(ATTEST)
  decide(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(measurementDecisionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, ATTEST, { managerOnly: true });
      if (m.status !== 'registrada') {
        throw new ProblemException('invalidState', 'A medição não está aguardando ateste.');
      }
      await this.sod.assertDifferentUsers(
        tx,
        'request_vs_approve',
        tenant.userId,
        m.registered_by!,
      );
      const to = body.decision === 'atestar' ? 'atestada' : 'devolvida';
      await guardRecord(
        tx.execute(sql`
          update contracts.contract_measurements
          set status = ${to}, decision_opinion = ${body.opinion}, decided_at = now(),
            decided_by = ${tenant.userId}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: body.decision === 'atestar' ? 'measurement.attested' : 'measurement.returned',
        entityType: 'contract_measurement',
        entityId: id,
        reason: body.opinion,
      });
      if (to === 'atestada') {
        await this.timeline.record(
          tx,
          tenant,
          m.contract_id,
          'measurement_attested',
          `Medição ${label(m)} atestada (${br(m.period_start)} a ${br(m.period_end)})`,
          { measurementId: id },
        );
      }
      return { id, status: to };
    });
  }

  @Post('measurements/:id/cancel')
  @RequirePermission(CREATE)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, CREATE);
      if (!['rascunho', 'devolvida'].includes(m.status)) {
        throw new ProblemException(
          'invalidState',
          'Só a medição em elaboração ou devolvida é cancelada.',
        );
      }
      await guardRecord(
        tx.execute(sql`
          update contracts.contract_measurements
          set status = 'cancelada', status_reason = ${body.reason}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'measurement.cancelled',
        entityType: 'contract_measurement',
        entityId: id,
        reason: body.reason,
      });
      return { id, status: 'cancelada' };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async assertInspection(tx: Transaction, contractId: string, inspectionId: string) {
    const { rows } = await tx.execute(sql`
      select 1 from contracts.inspections where id = ${inspectionId} and contract_id = ${contractId}`);
    if (!rows[0]) fieldError('inspectionId', 'inspeção deste contrato não encontrada');
  }

  private async assertItems(tx: Transaction, contractId: string, items: MeasurementItemInput[]) {
    const ids = [...new Set(items.map((i) => i.contractItemId).filter((v): v is string => !!v))];
    if (ids.length === 0) return;
    const { rows } = await tx.execute<{ id: string }>(sql`
      select id from contracts.contract_items
      where contract_id = ${contractId}
        and id in (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})`);
    const found = new Set(rows.map((r) => r.id));
    items.forEach((item, i) => {
      if (item.contractItemId && !found.has(item.contractItemId)) {
        fieldError(`items.${i}.contractItemId`, 'item deste contrato não encontrado');
      }
    });
  }

  private async insertItems(
    tx: Transaction,
    tenant: TenantRequestContext,
    measurementId: string,
    items: MeasurementItemInput[],
  ) {
    for (const item of items) {
      await tx.execute(sql`
        insert into contracts.measurement_items
          (tenant_id, measurement_id, contract_item_id, description, unit, reported_quantity,
           accepted_quantity, rejected_quantity, notes, created_by, updated_by)
        values (${tenant.tenantId}, ${measurementId}, ${item.contractItemId ?? null},
          ${item.description}, ${item.unit ?? null}, ${item.reportedQuantity},
          ${item.acceptedQuantity}, ${item.rejectedQuantity}, ${item.notes ?? null},
          ${tenant.userId}, ${tenant.userId})`);
    }
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<MeasurementRow>(sql`
      ${SELECT}
      where m.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Medição não encontrada.');
    return rows[0];
  }

  private async loadForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
    opts: { managerOnly?: boolean } = {},
  ) {
    const m = await this.loadVisible(tx, tenant, id);
    await this.access.lockForInspection(tx, tenant, m.contract_id, permission, opts);
    await tx.execute(
      sql`select 1 from contracts.contract_measurements where id = ${id} for update`,
    );
    return this.loadVisible(tx, tenant, id);
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<MeasurementDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows } = await tx.execute<{
      inspection_id: string | null;
      inspection_number: number | null;
      inspection_year: number | null;
      notes: string | null;
      pending_issues: string | null;
      technical_opinion: string | null;
      registered_by_name: string | null;
      decision_opinion: string | null;
      decided_by_name: string | null;
      status_reason: string | null;
      version: number;
    }>(sql`
      select m.inspection_id, i.number as inspection_number, i.year as inspection_year, m.notes,
        m.pending_issues, m.technical_opinion, ru.full_name as registered_by_name,
        m.decision_opinion, du.full_name as decided_by_name, m.status_reason, m.version
      from contracts.contract_measurements m
      left join contracts.inspections i on i.tenant_id = m.tenant_id and i.id = m.inspection_id
      left join core.users ru on ru.id = m.registered_by
      left join core.users du on du.id = m.decided_by
      where m.id = ${id}`);
    const d = rows[0]!;
    const { rows: items } = await tx.execute<{
      id: string;
      contract_item_id: string | null;
      ci_description: string | null;
      ci_unit: string | null;
      ci_quantity: string | null;
      previously_accepted: string | null;
      description: string;
      unit: string | null;
      reported_quantity: string;
      accepted_quantity: string;
      rejected_quantity: string;
      notes: string | null;
      exceeds: boolean | null;
    }>(sql`
      select mi.id, mi.contract_item_id, ci.description as ci_description, ci.unit as ci_unit,
        ci.quantity::text as ci_quantity, prev.total::text as previously_accepted,
        mi.description, mi.unit, mi.reported_quantity::text as reported_quantity,
        mi.accepted_quantity::text as accepted_quantity,
        mi.rejected_quantity::text as rejected_quantity, mi.notes,
        (ci.id is not null and prev.total + mi.accepted_quantity > ci.quantity) as exceeds
      from contracts.measurement_items mi
      left join contracts.contract_items ci
        on ci.tenant_id = mi.tenant_id and ci.id = mi.contract_item_id
      left join lateral (
        select coalesce(sum(o.accepted_quantity), 0) as total
        from contracts.measurement_items o
        join contracts.contract_measurements om on om.id = o.measurement_id
        where o.contract_item_id = mi.contract_item_id and om.status = 'atestada'
          and om.id <> mi.measurement_id
      ) prev on true
      where mi.measurement_id = ${id}
      order by mi.created_at, mi.id`);
    return {
      ...toSummary(r),
      inspection:
        d.inspection_id && d.inspection_number !== null && d.inspection_year !== null
          ? { id: d.inspection_id, number: d.inspection_number, year: d.inspection_year }
          : null,
      notes: d.notes,
      pendingIssues: d.pending_issues,
      technicalOpinion: d.technical_opinion,
      registeredBy: d.registered_by_name,
      decisionOpinion: d.decision_opinion,
      decidedBy: d.decided_by_name,
      statusReason: d.status_reason,
      version: d.version,
      items: items.map((i) => ({
        id: i.id,
        contractItem:
          i.contract_item_id && i.ci_description && i.ci_unit && i.ci_quantity
            ? {
                id: i.contract_item_id,
                description: i.ci_description,
                unit: i.ci_unit,
                contractedQuantity: i.ci_quantity,
                previouslyAccepted: i.previously_accepted ?? '0',
              }
            : null,
        description: i.description,
        unit: i.unit,
        reportedQuantity: i.reported_quantity,
        acceptedQuantity: i.accepted_quantity,
        rejectedQuantity: i.rejected_quantity,
        notes: i.notes,
        exceedsContracted: i.exceeds === true,
      })),
      evidences: await listEvidences(tx, sql`e.measurement_id = ${id}`),
      myDesignationRoles: await this.access.designationRoles(tx, tenant, r.contract_id),
      history: await recordHistory(tx, [id]),
    };
  }
}
