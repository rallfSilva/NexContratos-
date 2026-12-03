import type { RecordHistoryEntry } from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { uuidList } from '../contract-access.service';

interface HistoryRow extends Record<string, unknown> {
  id: string;
  action: 'created' | 'updated';
  from_status: string | null;
  to_status: string | null;
  changes: RecordHistoryEntry['changes'];
  reason: string | null;
  actor: string | null;
  occurred_at: Date;
}

/** Colunas técnicas que não interessam a quem lê o histórico. */
const HIDDEN = new Set(['updated_at', 'updated_by', 'version', 'created_at', 'created_by']);

/**
 * Histórico gravado pelo banco (`inspection_record_history`) dos registros informados, do mais
 * antigo para o mais novo.
 */
export async function recordHistory(
  tx: Transaction,
  recordIds: string[],
): Promise<RecordHistoryEntry[]> {
  if (recordIds.length === 0) return [];
  const { rows } = await tx.execute<HistoryRow>(sql`
    select h.id, h.action, h.from_status, h.to_status, h.changes, h.reason, h.occurred_at,
      us.full_name as actor
    from contracts.inspection_record_history h
    left join core.users us on us.id = h.actor_user_id
    where h.record_id = any(${uuidList(recordIds)})
    order by h.occurred_at, h.id`);
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    fromStatus: r.from_status,
    toStatus: r.to_status,
    changes: Object.fromEntries(Object.entries(r.changes).filter(([k]) => !HIDDEN.has(k))),
    reason: r.reason,
    actor: r.actor,
    occurredAt: new Date(r.occurred_at).toISOString(),
  }));
}

export const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/** Data de hoje no fuso dos órgãos (America/Sao_Paulo), calculada pelo banco. */
export async function todayLocal(tx: Transaction): Promise<string> {
  const { rows } = await tx.execute<{ today: string }>(
    sql`select (now() at time zone 'America/Sao_Paulo')::date::text as today`,
  );
  return rows[0]!.today;
}
