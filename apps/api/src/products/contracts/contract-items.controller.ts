import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  contractItemInputSchema,
  contractItemUpdateSchema,
  reasonBodySchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody } from '../../common/validation/zod';
import { AuditService } from '../../core/audit/audit.service';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';
import { ContractAccess } from './contract-access.service';
import { ContractTimeline } from './contract-timeline.service';
import { insertItem } from './contracts.controller';

const PERMISSION = 'contracts:item:manage';
/** Depois da aprovação, quantidade, preço e unidade só mudam por aditivo. */
const DESCRIPTIVE = ['code', 'description', 'specification', 'brandModel', 'notes'] as const;
const COLUMNS = {
  code: 'code',
  description: 'description',
  specification: 'specification',
  brandModel: 'brand_model',
  notes: 'notes',
  unit: 'unit',
  quantity: 'quantity',
  unitPrice: 'unit_price',
} as const;
type ItemField = keyof typeof COLUMNS;

interface ItemRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  position: number;
  description: string;
}

/**
 * Itens do contrato. Em rascunho tudo muda; depois da aprovação só os campos descritivos, com
 * motivo. Total e saldo são colunas geradas pelo banco (sem ponto flutuante).
 */
@ApiTags('Contratos')
@Controller({ version: '1' })
@RequireModule('contracts.core')
export class ContractItemsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
  ) {}

  @Post('contracts/:id/items')
  @RequirePermission(PERMISSION)
  add(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(contractItemInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.access.lockForWrite(tx, tenant, contractId, PERMISSION);
      if (contract.status !== 'draft') {
        throw new ProblemException(
          'invalidState',
          'Depois da aprovação, novos itens entram por termo aditivo.',
        );
      }
      const { rows } = await tx.execute<{ next: number }>(sql`
        select coalesce(max(position), 0)::int + 1 as next
        from contracts.contract_items where contract_id = ${contractId}`);
      const position = rows[0]!.next;
      const id = await insertItem(tx, tenant, contractId, position, body);
      await this.audit.record(tx, tenant, {
        action: 'contract_item.created',
        entityType: 'contract_item',
        entityId: id,
        after: { contractId, position, ...body },
      });
      await this.timeline.record(
        tx,
        tenant,
        contractId,
        'item_changed',
        `Item ${position} incluído: ${body.description}`,
        { itemId: id, position, operation: 'created' },
      );
      return { id, position };
    });
  }

  @Patch('contract-items/:id')
  @RequirePermission(PERMISSION)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(contractItemUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const item = await this.loadItem(tx, id);
      const contract = await this.access.lockForWrite(tx, tenant, item.contract_id, PERMISSION);
      if (!['draft', 'active', 'suspended'].includes(contract.status)) {
        throw new ProblemException('invalidState', 'O contrato está encerrado.');
      }
      const fields = (Object.keys(COLUMNS) as ItemField[]).filter((k) => body[k] !== undefined);
      if (contract.status !== 'draft') {
        const locked = fields.filter((k) => !(DESCRIPTIVE as readonly string[]).includes(k));
        if (locked.length > 0) {
          throw new ProblemException(
            'invalidState',
            'Depois da aprovação, quantidade, unidade e preço do item só mudam por termo aditivo.',
            { fields: locked },
          );
        }
        if (!body.reason) {
          throw new ProblemException('validation', 'Verifique os campos informados.', {
            errors: [{ field: 'reason', message: 'informe o motivo da alteração' }],
          });
        }
      }
      if (fields.length === 0) return { id };
      if (body.quantity !== undefined && Number(body.quantity) <= 0) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'quantity', message: 'a quantidade deve ser maior que zero' }],
        });
      }
      await tx.execute(sql`
        update contracts.contract_items set
          ${sql.join(
            fields.map((k) => sql`${sql.raw(COLUMNS[k])} = ${body[k] ?? null}`),
            sql`, `,
          )},
          updated_by = ${tenant.userId}
        where id = ${id}`);
      const after = Object.fromEntries(fields.map((k) => [k, body[k] ?? null]));
      await this.audit.record(tx, tenant, {
        action: 'contract_item.updated',
        entityType: 'contract_item',
        entityId: id,
        before: { position: item.position, description: item.description },
        after,
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        item.contract_id,
        'item_changed',
        `Item ${item.position} alterado${body.reason ? `: ${body.reason}` : ''}`,
        { itemId: id, position: item.position, operation: 'updated', fields },
      );
      return { id };
    });
  }

  /** Exclui o item do rascunho (o banco recusa excluir item de contrato aprovado). */
  @Post('contract-items/:id/remove')
  @RequirePermission(PERMISSION)
  remove(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const item = await this.loadItem(tx, id);
      const contract = await this.access.lockForWrite(tx, tenant, item.contract_id, PERMISSION);
      if (contract.status !== 'draft') {
        throw new ProblemException(
          'invalidState',
          'Itens de contrato aprovado não são excluídos; a supressão entra por termo aditivo.',
        );
      }
      await tx.execute(sql`delete from contracts.contract_items where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'contract_item.removed',
        entityType: 'contract_item',
        entityId: id,
        before: { position: item.position, description: item.description },
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        item.contract_id,
        'item_changed',
        `Item ${item.position} excluído do rascunho: ${body.reason}`,
        { itemId: id, position: item.position, operation: 'removed' },
      );
      return { id };
    });
  }

  private async loadItem(tx: Transaction, id: string): Promise<ItemRow> {
    const { rows } = await tx.execute<ItemRow>(sql`
      select id, contract_id, position, description
      from contracts.contract_items where id = ${id}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Item não encontrado.');
    return rows[0];
  }
}
