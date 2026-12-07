import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PlatformHarness, startPlatformHarness } from './platform-test-harness';

const SUPPORT = 'suporte@nexmind.invalid';
const OPS = 'operacao@nexmind.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const SUL = { tenant: 'exemplo-sul' };

let h: PlatformHarness;
let sulId: string;
let grantId: string;

const supportCount = async () =>
  (
    await h.owner.query(
      `select count(*)::int as n from core.access_logs where tenant_id = $1 and event = 'support_access'`,
      [sulId],
    )
  ).rows[0].n as number;

beforeAll(async () => {
  h = await startPlatformHarness({ PLATFORM_MFA_REQUIRED: 'false' });
  sulId = h.db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
}, 180_000);

afterAll(async () => {
  await h?.close();
});

describe('acesso excepcional de suporte (fase 14, entrega 5)', () => {
  it('só o suporte pede, com motivo; o administrador do órgão é avisado', async () => {
    const body = {
      tenantId: sulId,
      reason: 'Chamado 123: relatório não abre',
      durationMinutes: 60,
    };
    await (await h.as(OPS)).post('/v1/platform/support-access', body).expect(403);
    await (
      await h.as(SUPPORT)
    )
      .post('/v1/platform/support-access', { ...body, reason: 'curto' })
      .expect(422);
    await (
      await h.as(SUPPORT)
    )
      .post('/v1/platform/support-access', { ...body, durationMinutes: 300 })
      .expect(422);
    const res = await (await h.as(SUPPORT)).post('/v1/platform/support-access', body).expect(201);
    grantId = res.body.id;
    expect(res.body.notifiedAdmins).toBeGreaterThan(0);
    await (await h.as(SUPPORT)).post('/v1/platform/support-access', body).expect(409);
    const notes = await h.owner.query(
      `select title from core.notifications where tenant_id = $1 and type = 'suporte.acesso_solicitado'`,
      [sulId],
    );
    expect(notes.rows.length).toBeGreaterThan(0);
  });

  it('sem aprovação o suporte não entra no órgão', async () => {
    const res = await (await h.as(SUPPORT, SUL)).get('/v1/me');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await supportCount()).toBe(0);
  });

  it('o administrador do órgão vê o pedido e aprova; a janela começa na aprovação', async () => {
    const admin = await h.as(SUL_ADMIN, SUL);
    const list = await admin.get('/v1/support-access').expect(200);
    expect(list.body.items[0]).toMatchObject({
      id: grantId,
      status: 'pending',
      requester: expect.any(String),
      durationMinutes: 60,
      expiresAt: null,
    });
    const res = await admin.post(`/v1/support-access/${grantId}/approve`, {}).expect(201);
    const minutes = (new Date(res.body.expiresAt).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);
    await admin.post(`/v1/support-access/${grantId}/deny`, {}).expect(409);
    const audit = await h.owner.query(
      `select actor_type from core.audit_logs where tenant_id = $1 and action = 'support_access.approved'`,
      [sulId],
    );
    expect(audit.rows).toEqual([{ actor_type: 'user' }]);
  });

  it('aprovado, o suporte entra só para ler, com faixa e registro de cada acesso', async () => {
    const support = await h.as(SUPPORT, SUL);
    const me = await support.get('/v1/me').expect(200);
    expect(me.body.support).toMatchObject({ grantId });
    expect(me.body.tenant).toMatchObject({ slug: 'exemplo-sul', readOnly: true });
    expect(me.body.permissions).toContain('core:user:read');
    expect(me.body.permissions).not.toContain('core:user:read_sensitive');
    expect(me.body.permissions.every((p: string) => p.endsWith(':read'))).toBe(true);

    await support.get('/v1/users').expect(200);
    const write = await support.post('/v1/users/invite', {
      email: 'x@sul.exemplo.invalid',
      fullName: 'Pessoa de Teste',
      roles: [],
    });
    expect(write.status).toBe(423);
    // Aprovar acessos é do órgão: o suporte não aprova o próprio pedido.
    await support.get('/v1/support-access').expect(403);
    expect(await supportCount()).toBeGreaterThanOrEqual(3);

    const tenants = await (await h.as(SUPPORT)).get('/v1/me/tenants').expect(200);
    expect(tenants.body.items).toEqual([
      expect.objectContaining({ slug: 'exemplo-sul', support: expect.any(Object) }),
    ]);
  });

  it('o órgão revoga a qualquer momento e o acesso para na hora', async () => {
    const admin = await h.as(SUL_ADMIN, SUL);
    await admin.post(`/v1/support-access/${grantId}/revoke`).expect(201);
    const res = await (await h.as(SUPPORT, SUL)).get('/v1/me');
    expect(res.status).toBeGreaterThanOrEqual(400);
    const list = await admin.get('/v1/support-access').expect(200);
    expect(list.body.items[0]).toMatchObject({ status: 'revoked', revokedBy: 'tenant' });
  });

  it('o acesso acaba sozinho no prazo, e o pedido não pode ser alterado', async () => {
    const res = await (
      await h.as(SUPPORT)
    )
      .post('/v1/platform/support-access', {
        tenantId: sulId,
        reason: 'Chamado 124: conferir importação',
        durationMinutes: 15,
      })
      .expect(201);
    const id = res.body.id;
    await (await h.as(SUL_ADMIN, SUL)).post(`/v1/support-access/${id}/approve`, {}).expect(201);
    await (await h.as(SUPPORT, SUL)).get('/v1/me').expect(200);

    await expect(
      h.owner.query(`update core.support_access_grants set duration_minutes = 240 where id = $1`, [
        id,
      ]),
    ).rejects.toThrow(/não pode ser alterado/);
    await expect(
      h.owner.query(`delete from core.support_access_grants where id = $1`, [id]),
    ).rejects.toThrow();

    // Simula o fim do prazo (sem os gatilhos, que impedem mexer na janela).
    const c = await h.owner.connect();
    try {
      await c.query('set session_replication_role = replica');
      await c.query(
        `update core.support_access_grants set starts_at = now() - interval '2 hours',
           expires_at = now() - interval '1 minute' where id = $1`,
        [id],
      );
      await c.query('set session_replication_role = default');
    } finally {
      c.release();
    }
    const after = await (await h.as(SUPPORT, SUL)).get('/v1/me');
    expect(after.status).toBeGreaterThanOrEqual(400);
    const mine = await (await h.as(SUPPORT)).get('/v1/platform/support-access').expect(200);
    expect(mine.body.items.find((g: { id: string }) => g.id === id)).toMatchObject({
      status: 'expired',
    });
  });

  it('o suporte encerra o próprio pedido', async () => {
    const res = await (
      await h.as(SUPPORT)
    )
      .post('/v1/platform/support-access', {
        tenantId: sulId,
        reason: 'Chamado 125: resolvido por telefone',
      })
      .expect(201);
    await (
      await h.as(SUPPORT)
    )
      .post(`/v1/platform/support-access/${res.body.id}/revoke`)
      .expect(201);
    const list = await (await h.as(SUL_ADMIN, SUL)).get('/v1/support-access').expect(200);
    expect(list.body.items.find((g: { id: string }) => g.id === res.body.id)).toMatchObject({
      status: 'revoked',
      revokedBy: 'platform',
    });
  });
});
