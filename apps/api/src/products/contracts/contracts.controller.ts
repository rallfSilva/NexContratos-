import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  type ContractDetail,
  type ContractItem,
  type ContractList,
  type ContractStatus,
  type Designation,
  contractCancelSchema,
  contractInputSchema,
  contractListQuerySchema,
  contractStatusActionSchema,
  contractUpdateSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { z } from 'zod';
import {
  AnyMember,
  RequireModule,
  RequirePermission,
} from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { SegregationOfDutiesService } from '../../core/access/sod.service';
import { AuditService } from '../../core/audit/audit.service';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { OutboxService } from '../../core/outbox/outbox.service';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';
import { ContractAccess } from './contract-access.service';
import { DESIGNATION_COLUMNS, type DesignationRow, toDesignation } from './designations.controller';
import {
  CONTRACT_JOINS,
  CONTRACT_SUMMARY_COLUMNS,
  type ContractRow,
  isUniqueViolation,
  likePattern,
  toContractSummary,
} from './shared';

interface DetailRow extends ContractRow {
  process_number: string | null;
  signed_on: string | null;
  notes: string | null;
  status_reason: string | null;
  approved_at: Date | null;
  approved_by_name: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ItemRow extends Record<string, unknown> {
  id: string;
  position: number;
  description: string;
  unit: string;
  quantity: string;
  unit_price: string;
  total: string;
}

/** Situações em que o contrato ainda pode mudar. */
const OPEN: ContractStatus[] = ['draft', 'active', 'suspended'];

/** Campos que, depois da aprovação, só mudam por termo aditivo ou apostilamento (fase 04). */
const LOCKED_AFTER_APPROVAL = [
  'organizationId',
  'supplierId',
  'number',
  'object',
  'kind',
  'modality',
  'startsOn',
  'endsOn',
  'globalValue',
  'items',
] as const;

const STATUS_ACTIONS = {
  suspend: { from: ['active'], to: 'suspended', audit: 'contract.suspended', label: 'suspenso' },
  resume: { from: ['suspended'], to: 'active', audit: 'contract.resumed', label: 'retomado' },
  close: {
    from: ['active', 'suspended'],
    to: 'closed',
    audit: 'contract.closed',
    label: 'encerrado',
  },
} as const;

/** Contratos (módulo contracts.core). */
@ApiTags('Contratos')
@Controller({ path: 'contracts', version: '1' })
@RequireModule('contracts.core')
export class ContractsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly access: ContractAccess,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  /** Lista conforme o alcance do perfil (escopo U ou só contratos designados). */
  @Get()
  @AnyMember()
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<ContractList> {
    const q = parseQuery(contractListQuerySchema, raw);
    const term = likePattern(q.busca);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const { rows } = await tx.execute<ContractRow & { total: number }>(sql`
        select ${CONTRACT_SUMMARY_COLUMNS}, count(*) over ()::int as total
        ${CONTRACT_JOINS}
        where c.deleted_at is null and ${v.where}
          and (${q.situacao ?? null}::text is null or c.status = ${q.situacao ?? null})
          and (${q.fornecedor ?? null}::uuid is null or c.supplier_id = ${q.fornecedor ?? null})
          and (${q.vencendo ?? null}::int is null or (
                c.status = 'active' and c.ends_on between current_date
                  and current_date + ${q.vencendo ?? 0}::int))
          and (${term}::text is null
               or c.number ilike ${term} escape '\\' or c.object ilike ${term} escape '\\'
               or c.process_number ilike ${term} escape '\\' or s.name ilike ${term} escape '\\')
        order by ${q.vencendo ? sql`c.ends_on asc` : sql`c.starts_on desc, c.number desc`}
        limit ${q.limit} offset ${q.offset}
      `);
      return { items: rows.map(toContractSummary), total: rows[0]?.total ?? 0, scope: v.scope };
    });
  }

  @Get(':id')
  @AnyMember()
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ContractDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Registra o contrato como rascunho. A vigência começa com a aprovação. */
  @Post()
  @RequirePermission('contracts:contract:create')
  create(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(contractInputSchema, raw);
    return this.tenantDb
      .run(tenant, async (tx) => {
        await this.access.assertWriteScope(
          tx,
          tenant,
          'contracts:contract:create',
          body.organizationId,
          body.managingUnitId ?? null,
        );
        await this.assertReferences(tx, body.organizationId, body.managingUnitId, body.supplierId);
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.contracts
            (tenant_id, organization_id, managing_unit_id, supplier_id, number, process_number,
             object, kind, modality, signed_on, starts_on, ends_on, global_value, notes,
             created_by, updated_by)
          values (${tenant.tenantId}, ${body.organizationId}, ${body.managingUnitId ?? null},
            ${body.supplierId}, ${body.number}, ${body.processNumber ?? null}, ${body.object},
            ${body.kind}, ${body.modality}, ${body.signedOn ?? null}, ${body.startsOn},
            ${body.endsOn}, ${body.globalValue}, ${body.notes ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id`);
        const id = rows[0]!.id;
        await this.replaceItems(tx, tenant, id, body.items);
        await this.audit.record(tx, tenant, {
          action: 'contract.created',
          entityType: 'contract',
          entityId: id,
          after: body,
        });
        await this.outbox.publish(tx, tenant, 'contracts.contract.created', { contractId: id });
        return { id };
      })
      .catch(rethrowDuplicate);
  }

  /** Edita o rascunho livremente; depois da aprovação, só dados acessórios e com motivo. */
  @Patch(':id')
  @RequirePermission('contracts:contract:update')
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(contractUpdateSchema, raw);
    return this.tenantDb
      .run(tenant, async (tx) => {
        const before = await this.loadForWrite(tx, tenant, id, 'contracts:contract:update');
        if (!OPEN.includes(before.status)) {
          throw new ProblemException(
            'invalidState',
            'Contrato encerrado, rescindido ou cancelado não pode ser alterado.',
          );
        }
        const isDraft = before.status === 'draft';
        if (!isDraft) {
          const locked = LOCKED_AFTER_APPROVAL.filter((k) => body[k] !== undefined);
          if (locked.length > 0) {
            throw new ProblemException(
              'invalidState',
              'Depois da aprovação, partes, objeto, vigência, valor e itens só mudam por termo aditivo ou apostilamento.',
              { fields: locked },
            );
          }
          if (!body.reason) {
            throw new ProblemException('validation', 'Verifique os campos informados.', {
              errors: [{ field: 'reason', message: 'informe o motivo da alteração' }],
            });
          }
        }
        const organizationId = body.organizationId ?? before.organization_id;
        const managingUnitId =
          body.managingUnitId === undefined ? before.managing_unit_id : body.managingUnitId;
        await this.access.assertWriteScope(
          tx,
          tenant,
          'contracts:contract:update',
          organizationId,
          managingUnitId,
        );
        await this.assertReferences(
          tx,
          organizationId,
          managingUnitId,
          body.supplierId ?? before.supplier_id,
        );
        const startsOn = body.startsOn ?? before.starts_on;
        const endsOn = body.endsOn ?? before.ends_on;
        if (endsOn < startsOn) {
          throw new ProblemException('validation', 'Verifique os campos informados.', {
            errors: [
              {
                field: 'endsOn',
                message: 'o fim da vigência deve ser igual ou posterior ao início',
              },
            ],
          });
        }

        const set = (col: string, value: unknown) =>
          value === undefined ? sql`` : sql`${sql.raw(col)} = ${value},`;
        await tx.execute(sql`
          update contracts.contracts set
            ${set('organization_id', body.organizationId)}
            ${set('managing_unit_id', body.managingUnitId)}
            ${set('supplier_id', body.supplierId)} ${set('number', body.number)}
            ${set('process_number', body.processNumber)} ${set('object', body.object)}
            ${set('kind', body.kind)} ${set('modality', body.modality)}
            ${set('signed_on', body.signedOn)} ${set('starts_on', body.startsOn)}
            ${set('ends_on', body.endsOn)} ${set('global_value', body.globalValue)}
            ${set('notes', body.notes)}
            updated_by = ${tenant.userId}
          where id = ${id}`);
        if (body.items !== undefined && isDraft)
          await this.replaceItems(tx, tenant, id, body.items);

        const { reason, ...changes } = body;
        await this.audit.record(tx, tenant, {
          action: 'contract.updated',
          entityType: 'contract',
          entityId: id,
          before: pick(before, Object.keys(changes)),
          after: changes,
          reason,
        });
        return { id };
      })
      .catch(rethrowDuplicate);
  }

  /** Aprova o rascunho: o contrato passa a vigente. Quem registrou não aprova (SoD). */
  @Post(':id/approve')
  @RequirePermission('contracts:contract:approve')
  approve(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const c = await this.loadForWrite(tx, tenant, id, 'contracts:contract:approve');
      if (c.status !== 'draft') {
        throw new ProblemException('invalidState', 'Só um rascunho pode ser aprovado.');
      }
      if (c.created_by) {
        await this.sod.assertDifferentUsers(tx, 'request_vs_approve', tenant.userId, c.created_by);
      }
      await tx.execute(sql`
        update contracts.contracts set status = 'active', approved_by = ${tenant.userId},
          approved_at = now(), signed_on = coalesce(signed_on, current_date),
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'contract.approved',
        entityType: 'contract',
        entityId: id,
        before: { status: 'draft' },
        after: { status: 'active' },
      });
      await this.outbox.publish(tx, tenant, 'contracts.contract.approved', { contractId: id });
      return { id, status: 'active' as const };
    });
  }

  /** Suspende, retoma ou encerra, sempre com motivo. */
  @Post(':id/status')
  @RequirePermission('contracts:contract:update')
  changeStatus(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(contractStatusActionSchema, raw);
    const rule = STATUS_ACTIONS[body.action];
    return this.tenantDb.run(tenant, async (tx) => {
      const c = await this.loadForWrite(tx, tenant, id, 'contracts:contract:update');
      if (!(rule.from as readonly string[]).includes(c.status)) {
        throw new ProblemException(
          'invalidState',
          `Um contrato na situação atual não pode ser ${rule.label}.`,
        );
      }
      await this.setStatus(tx, tenant, id, c.status, rule.to, rule.audit, body.reason);
      return { id, status: rule.to };
    });
  }

  /** Rascunho é cancelado; contrato vigente ou suspenso é rescindido. Motivo obrigatório. */
  @Post(':id/cancel')
  @RequirePermission('contracts:contract:cancel')
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(contractCancelSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const c = await this.loadForWrite(tx, tenant, id, 'contracts:contract:cancel');
      if (!OPEN.includes(c.status)) {
        throw new ProblemException('invalidState', 'O contrato já está encerrado.');
      }
      const to = c.status === 'draft' ? 'cancelled' : 'terminated';
      await this.setStatus(
        tx,
        tenant,
        id,
        c.status,
        to,
        to === 'cancelled' ? 'contract.cancelled' : 'contract.terminated',
        body.reason,
      );
      return { id, status: to };
    });
  }

  // -------------------------------------------------------------------------

  private async setStatus(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    from: string,
    to: string,
    action: string,
    reason: string,
  ) {
    await tx.execute(sql`
      update contracts.contracts set status = ${to}, status_reason = ${reason},
        updated_by = ${tenant.userId}
      where id = ${id}`);
    await this.audit.record(tx, tenant, {
      action,
      entityType: 'contract',
      entityId: id,
      before: { status: from },
      after: { status: to },
      reason,
    });
    await this.outbox.publish(tx, tenant, `contracts.contract.${to}`, { contractId: id });
  }

  /** Carrega o contrato que o usuário enxerga; 404 também quando está fora do alcance. */
  private async loadRow(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<DetailRow> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<DetailRow>(sql`
      select ${CONTRACT_SUMMARY_COLUMNS},
        c.process_number, c.signed_on::text as signed_on, c.notes, c.status_reason,
        c.approved_at, ap.full_name as approved_by_name, c.created_by, c.created_at, c.updated_at
      ${CONTRACT_JOINS}
      left join core.users ap on ap.id = c.approved_by
      where c.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Contrato não encontrado.');
    return rows[0];
  }

  private async loadForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
  ): Promise<DetailRow> {
    const row = await this.loadRow(tx, tenant, id);
    await this.access.assertWriteScope(
      tx,
      tenant,
      permission,
      row.organization_id,
      row.managing_unit_id,
    );
    // Trava a linha até o fim da transação (duas aprovações simultâneas não passam).
    await tx.execute(sql`select 1 from contracts.contracts where id = ${id} for update`);
    return row;
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ContractDetail> {
    const r = await this.loadRow(tx, tenant, id);
    const perms = await this.access.permissions(tx, tenant);
    const { rows: items } = await tx.execute<ItemRow>(sql`
      select id, position, description, unit, quantity::text as quantity,
        unit_price::text as unit_price, round(quantity * unit_price, 2)::text as total
      from contracts.contract_items where contract_id = ${id} order by position`);
    const { rows: sum } = await tx.execute<{ total: string }>(sql`
      select coalesce(sum(round(quantity * unit_price, 2)), 0)::numeric(18,2)::text as total
      from contracts.contract_items where contract_id = ${id}`);

    let designations: Designation[] | null = null;
    if (perms.has('contracts:designation:read')) {
      const { rows } = await tx.execute<DesignationRow>(sql`
        select ${DESIGNATION_COLUMNS}
        from contracts.contract_designations d
        join contracts.contracts c on c.id = d.contract_id
        join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
        join core.users pu on pu.id = m.user_id
        where d.contract_id = ${id}
        order by d.revoked_at nulls first, d.role, d.is_substitute, pu.full_name`);
      designations = rows.map(toDesignation);
    }

    const open = OPEN.includes(r.status);
    return {
      ...toContractSummary(r),
      processNumber: r.process_number,
      signedOn: r.signed_on,
      notes: r.notes,
      statusReason: r.status_reason,
      approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
      approvedBy: r.approved_by_name,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
      items: items.map((i): ContractItem => ({
        id: i.id,
        position: i.position,
        description: i.description,
        unit: i.unit,
        quantity: i.quantity,
        unitPrice: i.unit_price,
        total: i.total,
      })),
      itemsTotal: sum[0]?.total ?? '0.00',
      designations,
      can: {
        edit: open && perms.has('contracts:contract:update'),
        approve: r.status === 'draft' && perms.has('contracts:contract:approve'),
        changeStatus:
          (r.status === 'active' || r.status === 'suspended') &&
          perms.has('contracts:contract:update'),
        cancel: open && perms.has('contracts:contract:cancel'),
        designate: open && perms.has('contracts:designation:manage'),
      },
    };
  }

  private async replaceItems(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    items: z.output<typeof contractInputSchema>['items'],
  ) {
    await tx.execute(sql`delete from contracts.contract_items where contract_id = ${contractId}`);
    let position = 0;
    for (const item of items) {
      position += 1;
      await tx.execute(sql`
        insert into contracts.contract_items
          (tenant_id, contract_id, position, description, unit, quantity, unit_price,
           created_by, updated_by)
        values (${tenant.tenantId}, ${contractId}, ${position}, ${item.description}, ${item.unit},
          ${item.quantity}, ${item.unitPrice}, ${tenant.userId}, ${tenant.userId})`);
    }
  }

  /** Entidade, unidade e fornecedor precisam existir no órgão (o RLS já esconde os de fora). */
  private async assertReferences(
    tx: Transaction,
    organizationId: string,
    unitId: string | null | undefined,
    supplierId: string,
  ) {
    const { rows } = await tx.execute<{ org: boolean; unit: boolean; supplier: string | null }>(sql`
      select
        exists (select 1 from core.organizations where id = ${organizationId} and deleted_at is null) as org,
        (${unitId ?? null}::uuid is null or exists (
          select 1 from core.organizational_units
          where id = ${unitId ?? null} and organization_id = ${organizationId} and deleted_at is null
        )) as unit,
        (select status from contracts.suppliers where id = ${supplierId} and deleted_at is null) as supplier`);
    const r = rows[0]!;
    const errors: { field: string; message: string }[] = [];
    if (!r.org) errors.push({ field: 'organizationId', message: 'entidade não encontrada' });
    if (!r.unit) {
      errors.push({ field: 'managingUnitId', message: 'unidade não pertence à entidade' });
    }
    if (!r.supplier) errors.push({ field: 'supplierId', message: 'fornecedor não encontrado' });
    else if (r.supplier !== 'active') {
      errors.push({ field: 'supplierId', message: 'fornecedor inativo' });
    }
    if (errors.length) {
      throw new ProblemException('validation', 'Verifique os campos informados.', { errors });
    }
  }
}

function rethrowDuplicate(error: unknown): never {
  if (isUniqueViolation(error, 'contracts_tenant_org_number_key')) {
    throw new ProblemException('conflict', 'Já existe contrato com este número nesta entidade.');
  }
  throw error;
}

const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
function pick(row: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(
    keys.filter((k) => k !== 'items').map((k) => [k, row[toSnake(k)] ?? null]),
  );
}
