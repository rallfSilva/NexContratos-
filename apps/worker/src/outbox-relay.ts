import type { Pool } from 'pg';
import { QUEUES, type QueueName } from './queues.js';

export interface OutboxEvent {
  id: string;
  tenantId: string;
  eventType: string;
  eventVersion: number;
  payload: Record<string, unknown>;
  correlationId: string | null;
  actorUserId: string | null;
  occurredAt: Date;
}

export type EnqueueFn = (queue: QueueName, event: OutboxEvent) => Promise<void>;

/**
 * Eventos de e-mail vão para a fila de notificações, os de arquivo para a de arquivos
 * (antivírus), os avisos imediatos da fiscalização para a de alertas, o processamento dos
 * documentos para a de documentos e os demais para integrações.
 */
export function queueFor(eventType: string): QueueName {
  if (eventType.startsWith('core.notification.')) return QUEUES.notifications;
  if (eventType.startsWith('core.file.')) return QUEUES.files;
  if (eventType.startsWith('contracts.occurrence.')) return QUEUES.alerts;
  if (eventType.startsWith('contracts.report.')) return QUEUES.reports;
  if (eventType.startsWith('contracts.document.')) return QUEUES.documents;
  if (eventType.startsWith('contracts.ai.')) return QUEUES.ai;
  return QUEUES.integrations;
}

export interface RelayResult {
  claimed: number;
  published: number;
  failed: number;
}

/**
 * Publica um lote do outbox. Os eventos ficam travados (SKIP LOCKED) até o COMMIT, então vários
 * workers nunca pegam o mesmo evento. O `jobId` da fila é o id do evento: se o worker cair depois
 * de enfileirar e antes do COMMIT, a republicação não duplica o job.
 */
export async function relayOutbox(
  pool: Pool,
  enqueue: EnqueueFn,
  options: { batchSize: number; maxAttempts: number },
): Promise<RelayResult> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{
      id: string;
      tenant_id: string;
      event_type: string;
      event_version: number;
      payload: Record<string, unknown>;
      correlation_id: string | null;
      actor_user_id: string | null;
      occurred_at: Date;
    }>('select * from core.claim_outbox_events($1)', [options.batchSize]);

    const done: string[] = [];
    let failed = 0;
    for (const r of rows) {
      const event: OutboxEvent = {
        id: r.id,
        tenantId: r.tenant_id,
        eventType: r.event_type,
        eventVersion: r.event_version,
        payload: r.payload,
        correlationId: r.correlation_id,
        actorUserId: r.actor_user_id,
        occurredAt: r.occurred_at,
      };
      try {
        await enqueue(queueFor(event.eventType), event);
        done.push(event.id);
      } catch (error) {
        failed += 1;
        await client.query('select core.mark_outbox_failed($1, $2, $3)', [
          event.id,
          error instanceof Error ? error.message : String(error),
          options.maxAttempts,
        ]);
      }
    }
    if (done.length > 0) {
      await client.query('select core.mark_outbox_published($1::uuid[])', [done]);
    }
    await client.query('commit');
    return { claimed: rows.length, published: done.length, failed };
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
