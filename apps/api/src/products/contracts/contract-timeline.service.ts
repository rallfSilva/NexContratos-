import { Injectable } from '@nestjs/common';
import type { ContractEvent, ContractEventType } from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { TenantRequestContext } from '../../core/auth/auth.types';

interface EventRow extends Record<string, unknown> {
  id: string;
  type: ContractEventType;
  description: string;
  occurred_at: Date;
  actor: string | null;
  document_id: string | null;
  data: Record<string, unknown>;
}

/**
 * Linha do tempo do contrato. A tabela é somente de inserção: um evento gravado não muda nem
 * some. Cada ação sobre o contrato grava o seu evento na mesma transação.
 */
@Injectable()
export class ContractTimeline {
  async record(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    type: ContractEventType,
    description: string,
    data: Record<string, unknown> = {},
    documentId: string | null = null,
  ): Promise<void> {
    await tx.execute(sql`
      insert into contracts.contract_events
        (tenant_id, contract_id, actor_user_id, type, description, data, document_id)
      values (${tenant.tenantId}, ${contractId}, ${tenant.userId}, ${type}, ${description},
        ${JSON.stringify(data)}::jsonb, ${documentId})`);
  }

  async list(
    tx: Transaction,
    contractId: string,
    limit: number,
    offset: number,
  ): Promise<{ items: ContractEvent[]; total: number }> {
    const { rows } = await tx.execute<EventRow & { total: number }>(sql`
      select e.id, e.type, e.description, e.occurred_at, us.full_name as actor, e.document_id,
        e.data, count(*) over ()::int as total
      from contracts.contract_events e
      left join core.users us on us.id = e.actor_user_id
      where e.contract_id = ${contractId}
      order by e.occurred_at desc, e.id desc
      limit ${limit} offset ${offset}`);
    return { items: rows.map(toEvent), total: rows[0]?.total ?? 0 };
  }
}

const toEvent = (r: EventRow): ContractEvent => ({
  id: r.id,
  type: r.type,
  description: r.description,
  occurredAt: new Date(r.occurred_at).toISOString(),
  actor: r.actor,
  documentId: r.document_id,
  data: r.data,
});
