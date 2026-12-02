import { Injectable } from '@nestjs/common';
import { type Transaction, sql } from '@nexmind/database';
import type { TenantRequestContext } from '../auth/auth.types';

/**
 * Outbox transacional (INTEGRATIONS.md): o evento é gravado na mesma transação do fato de
 * negócio. O worker o publica depois, com retentativas, sem nunca perder nem duplicar o fato.
 * Tipo no formato `modulo.entidade.acao` (ex.: core.settings.updated).
 */
@Injectable()
export class OutboxService {
  async publish(
    tx: Transaction,
    ctx: TenantRequestContext,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.execute(sql`
      insert into core.outbox_events (tenant_id, event_type, payload, correlation_id, actor_user_id)
      values (${ctx.tenantId}, ${eventType}, ${JSON.stringify(payload)}::jsonb,
              ${ctx.correlationId ?? null}, ${ctx.userId})
    `);
  }
}
