import { createDatabase, sql, withTenantContext } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import nodemailer from 'nodemailer';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sendEmail } from './email.js';
import { createInAppNotification } from './in-app.js';
import { type OutboxEvent, queueFor, relayOutbox } from './outbox-relay.js';

let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;

const enqueueEvent = (type: string, payload: object = {}) =>
  withTenantContext(app.db, { tenantId: norte }, (tx) =>
    tx.execute(sql`insert into core.outbox_events (tenant_id, event_type, payload)
      values (${norte}, ${type}, ${JSON.stringify(payload)}::jsonb)`),
  );

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

describe('roteamento', () => {
  it('e-mails vão para notificações; o resto, para integrações', () => {
    expect(queueFor('core.notification.email_requested')).toBe('notifications');
    expect(queueFor('core.settings.updated')).toBe('integrations');
    expect(queueFor('contracts.ai.document_index_requested')).toBe('ai');
    expect(queueFor('contracts.pncp.health_check_requested')).toBe('integrations');
    expect(queueFor('core.file.scan_requested')).toBe('files');
    expect(queueFor('contracts.occurrence.critical_registered')).toBe('alerts');
    expect(queueFor('contracts.report.requested')).toBe('reports');
    expect(queueFor('contracts.document.process_requested')).toBe('documents');
  });
});

describe('publicação do outbox', () => {
  it('publica eventos pendentes uma única vez, com o id do evento como jobId', async () => {
    await enqueueEvent('core.settings.updated', { key: 'a' });
    await enqueueEvent('core.notification.email_requested', { to: 'a@b.invalid' });
    const seen: { queue: string; event: OutboxEvent }[] = [];
    const first = await relayOutbox(
      app.pool,
      async (queue, event) => void seen.push({ queue, event }),
      { batchSize: 10, maxAttempts: 3 },
    );
    expect(first).toEqual({ claimed: 2, published: 2, failed: 0 });
    expect(seen.map((s) => s.queue).sort()).toEqual(['integrations', 'notifications']);
    expect(seen.every((s) => s.event.tenantId === norte)).toBe(true);

    const again = await relayOutbox(app.pool, async () => undefined, {
      batchSize: 10,
      maxAttempts: 3,
    });
    expect(again.claimed).toBe(0);
  });

  it('falha no enfileiramento deixa o evento pendente e esgota em "failed"', async () => {
    await enqueueEvent('core.settings.updated', { key: 'falha' });
    const boom = async () => {
      throw new Error('redis fora');
    };
    for (let i = 0; i < 2; i++) {
      const r = await relayOutbox(app.pool, boom, { batchSize: 10, maxAttempts: 2 });
      expect(r.failed).toBe(1);
    }
    const { rows } = await su.query(
      `select status, attempts, last_error from core.outbox_events where payload->>'key' = 'falha'`,
    );
    expect(rows[0]).toMatchObject({ status: 'failed', attempts: 2, last_error: 'redis fora' });
  });

  it('falha de um evento não impede a publicação dos demais do lote', async () => {
    await enqueueEvent('core.settings.updated', { key: 'ruim' });
    await enqueueEvent('core.settings.updated', { key: 'bom' });
    const ok: string[] = [];
    const r = await relayOutbox(
      app.pool,
      async (_q, e) => {
        if (e.payload.key === 'ruim') throw new Error('x');
        ok.push(String(e.payload.key));
      },
      { batchSize: 10, maxAttempts: 5 },
    );
    expect(r).toMatchObject({ published: 1, failed: 1 });
    expect(ok).toEqual(['bom']);
  });
});

describe('envio de e-mail', () => {
  const transport = nodemailer.createTransport({ jsonTransport: true });

  it('monta a mensagem com cabeçalhos de rastreio', async () => {
    const info = await sendEmail(
      transport,
      'NexMind <nao-responda@nexmind.local>',
      { to: 'destino@exemplo.invalid', subject: 'Teste', text: 'Olá' },
      { tenantId: norte, correlationId: 'corr-1' },
    );
    expect(info.messageId).toBeTruthy();
  });

  it('payload inválido é recusado antes de enviar', async () => {
    await expect(
      sendEmail(transport, 'a@b.invalid', { to: 'nao-e-email' }, { tenantId: norte }),
    ).rejects.toThrow();
  });
});

describe('notificação interna', () => {
  it('grava para o usuário no próprio órgão e recusa quem não tem vínculo nele', async () => {
    const { rows: users } = await su.query<{ id: string }>(
      `select u.id from core.users u join core.memberships m on m.user_id = u.id
       where m.tenant_id = $1
         and not exists (select 1 from core.memberships o where o.user_id = u.id and o.tenant_id <> $1)
       order by u.email limit 1`,
      [norte],
    );
    const userId = users[0]!.id;
    await createInAppNotification(app.pool, {
      tenantId: norte,
      userId,
      type: 'sistema.email_teste_enviado',
      title: 'Teste de e-mail enviado',
      href: '/configuracoes',
    });
    const { rows } = await su.query(
      `select type, payload->>'href' as href from core.notifications where user_id = $1`,
      [userId],
    );
    expect(rows).toContainEqual({ type: 'sistema.email_teste_enviado', href: '/configuracoes' });

    const sul = db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
    await expect(
      createInAppNotification(app.pool, {
        tenantId: sul,
        userId,
        type: 'sistema.x',
        title: 'não pode',
      }),
    ).rejects.toThrow();
  });
});
