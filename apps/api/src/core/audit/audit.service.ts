import { Injectable } from '@nestjs/common';
import { type Transaction, sql } from '@nexmind/database';
import type { TenantRequestContext } from '../auth/auth.types';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | undefined;
  before?: unknown;
  after?: unknown;
  reason?: string | undefined;
}

export interface AuditRow {
  sequence: number;
  occurredAt: string;
  actorUserId: string | null;
  actorType: string;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeData: unknown;
  afterData: unknown;
  reason: string | null;
  correlationId: string | null;
}

export interface IntegrityResult {
  valid: boolean;
  checkedEvents: number;
  brokenSequence: number | null;
  reason: string | null;
}

/**
 * Trilha de auditoria. A gravação acontece NA MESMA transação do fato de negócio (se um falha, os
 * dois falham). Sequência e hashes são calculados pelo banco (gatilho), não pela aplicação.
 */
@Injectable()
export class AuditService {
  async record(tx: Transaction, ctx: TenantRequestContext, entry: AuditEntry): Promise<void> {
    await tx.execute(sql`
      insert into core.audit_logs
        (tenant_id, sequence, actor_user_id, actor_type, action, entity_type, entity_id,
         before_data, after_data, reason, ip, user_agent, correlation_id)
      values
        (${ctx.tenantId}, 0, ${ctx.userId}, ${ctx.external ? 'external' : ctx.support ? 'support' : 'user'}, ${entry.action}, ${entry.entityType},
         ${entry.entityId ?? null}, ${json(entry.before)}::jsonb, ${json(entry.after)}::jsonb,
         ${entry.reason ?? null}, ${ctx.ip ?? null}::inet, ${ctx.userAgent ?? null}, ${ctx.correlationId ?? null})
    `);
  }

  async list(
    tx: Transaction,
    filters: { entityType?: string; action?: string; beforeSequence?: number; limit: number },
  ): Promise<{ items: AuditRow[]; nextCursor: number | null }> {
    const { rows } = await tx.execute<{
      sequence: string;
      occurred_at: Date;
      actor_user_id: string | null;
      actor_type: string;
      action: string;
      entity_type: string;
      entity_id: string | null;
      before_data: unknown;
      after_data: unknown;
      reason: string | null;
      correlation_id: string | null;
    }>(sql`
      select sequence, occurred_at, actor_user_id, actor_type, action, entity_type, entity_id,
             before_data, after_data, reason, correlation_id
      from core.audit_logs
      where (${filters.entityType ?? null}::text is null or entity_type = ${filters.entityType ?? null})
        and (${filters.action ?? null}::text is null or action = ${filters.action ?? null})
        and (${filters.beforeSequence ?? null}::bigint is null or sequence < ${filters.beforeSequence ?? null})
      order by sequence desc
      limit ${filters.limit + 1}
    `);
    const page = rows.slice(0, filters.limit);
    const items = page.map((r) => ({
      sequence: Number(r.sequence),
      occurredAt: new Date(r.occurred_at).toISOString(),
      actorUserId: r.actor_user_id,
      actorType: r.actor_type,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      beforeData: r.before_data,
      afterData: r.after_data,
      reason: r.reason,
      correlationId: r.correlation_id,
    }));
    return {
      items,
      nextCursor: rows.length > filters.limit ? (items[items.length - 1]?.sequence ?? null) : null,
    };
  }

  async verify(tx: Transaction): Promise<IntegrityResult> {
    const { rows } = await tx.execute<{
      checked: string;
      broken_sequence: string | null;
      reason: string | null;
    }>(sql`select * from core.verify_audit_chain()`);
    const r = rows[0]!;
    return {
      valid: r.broken_sequence === null,
      checkedEvents: Number(r.checked),
      brokenSequence: r.broken_sequence === null ? null : Number(r.broken_sequence),
      reason: r.reason,
    };
  }
}

function json(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value);
}
