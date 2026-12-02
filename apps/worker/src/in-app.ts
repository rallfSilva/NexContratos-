import type { Pool } from 'pg';

export interface InAppNotification {
  tenantId: string;
  userId: string;
  /** `categoria.evento` (ver NOTIFICATION_CATEGORIES em @nexmind/contracts). */
  type: string;
  title: string;
  body?: string;
  /** Caminho interno do registro relacionado. */
  href?: string;
}

/**
 * Grava uma notificação interna com o contexto do órgão (RLS forçada) e apenas para quem
 * tem vínculo ativo nele.
 */
export async function createInAppNotification(
  pool: Pick<Pool, 'connect'>,
  n: InAppNotification,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(
      "select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
      [n.tenantId, n.userId],
    );
    // Só grava para quem tem vínculo ativo no órgão: um evento nunca notifica alguém de fora.
    const res = await client.query(
      `insert into core.notifications (tenant_id, user_id, type, title, body, payload, channel)
       select $1, $2, $3, $4, $5, $6::jsonb, 'in_app'
       where exists (
         select 1 from core.memberships m
         where m.tenant_id = $1 and m.user_id = $2 and m.status = 'active'
       )`,
      [
        n.tenantId,
        n.userId,
        n.type,
        n.title,
        n.body ?? null,
        JSON.stringify(n.href ? { href: n.href } : {}),
      ],
    );
    if (res.rowCount !== 1) throw new Error('usuário sem vínculo ativo no órgão');
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
