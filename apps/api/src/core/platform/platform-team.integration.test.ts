import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PlatformHarness, startPlatformHarness } from './platform-test-harness';

const SUPER = 'plataforma@nexmind.invalid';
const SUPPORT = 'suporte@nexmind.invalid';
const OPS = 'operacao@nexmind.invalid';
const COMMERCIAL = 'comercial@nexmind.invalid';

let h: PlatformHarness;

beforeAll(async () => {
  h = await startPlatformHarness({
    PLATFORM_MFA_REQUIRED: 'true',
    PLATFORM_RATE_LIMIT_PER_MINUTE: '60',
  });
}, 180_000);

afterAll(async () => {
  await h?.close();
});

describe('acesso da equipe NexMind (fase 14, entrega 0)', () => {
  it('"quem sou eu" traz papel e permissões', async () => {
    const res = await (await h.as(OPS)).get('/v1/platform/me').expect(200);
    expect(res.body.role).toBe('platform_operations');
    expect(res.body.permissions).toContain('platform:tenants:manage');
    expect(res.body.permissions).not.toContain('platform:team:manage');
  });

  it('sem segundo fator no token, a equipe é recusada', async () => {
    const res = await (await h.as(SUPER, { amr: ['pwd'] })).get('/v1/platform/me').expect(403);
    expect(res.body.type).toBe('urn:nexmind:problem:mfa-required');
  });

  it('usuário de órgão continua fora do painel', async () => {
    await (await h.as('admin@norte.exemplo.invalid')).get('/v1/platform/me').expect(403);
  });

  it('permissão é conferida por rota', async () => {
    const res = await (await h.as(SUPPORT)).get('/v1/platform/team').expect(403);
    expect(res.body.type).toBe('urn:nexmind:problem:permission-denied');
    await (await h.as(SUPPORT)).get('/v1/platform/tenants').expect(200);
    // O bloqueio da IA deixou de ser só do superadmin: a operação também pode; o suporte não.
    const norte = h.db.tenants.find((t) => t.slug === 'exemplo-norte')!;
    await (
      await h.as(SUPPORT)
    )
      .post(`/v1/platform/ai/${norte.id}/block`, { reason: 'teste de permissão do suporte' })
      .expect(403);
  });
});

describe('gestão da equipe', () => {
  let memberId: string;

  it('convida com motivo, exige MFA na conta e manda a ativação para o painel', async () => {
    const res = await (
      await h.as(SUPER)
    )
      .post('/v1/platform/team', {
        email: 'Nova.Pessoa@nexmind.invalid',
        fullName: 'Nova Pessoa',
        role: 'platform_support',
        reason: 'Reforço no atendimento de implantação',
      })
      .expect(201);
    memberId = res.body.id;
    expect(res.body.email).toBe('nova.pessoa@nexmind.invalid');
    expect(res.body.activationSent).toBe(true);
    const sub = h.idp.accounts.get('nova.pessoa@nexmind.invalid')!;
    expect(h.idp.mfa).toContain(sub);
    expect(h.idp.activations).toContainEqual({ subject: sub, target: 'platform' });

    await (
      await h.as(SUPER)
    )
      .post('/v1/platform/team', {
        email: 'nova.pessoa@nexmind.invalid',
        fullName: 'Nova Pessoa',
        role: 'platform_support',
        reason: 'Tentativa de convite repetido',
      })
      .expect(409);
  });

  it('sem motivo, nada muda', async () => {
    await (
      await h.as(SUPER)
    )
      .post(`/v1/platform/team/${memberId}/role`, { role: 'platform_operations', reason: 'x' })
      .expect(422);
  });

  it('muda papel e desativa, sempre na trilha', async () => {
    await (
      await h.as(SUPER)
    )
      .post(`/v1/platform/team/${memberId}/role`, {
        role: 'platform_operations',
        reason: 'Passou a cuidar das implantações',
      })
      .expect(201);
    await (
      await h.as(SUPER)
    )
      .post(`/v1/platform/team/${memberId}/deactivate`, { reason: 'Saiu da equipe NexMind' })
      .expect(201);

    const sub = h.idp.accounts.get('nova.pessoa@nexmind.invalid')!;
    await (await h.as('nova.pessoa@nexmind.invalid', { sub })).get('/v1/platform/me').expect(403);

    const audit = await (
      await h.as(SUPER)
    )
      .get('/v1/platform/audit?action=platform.team')
      .expect(200);
    const actions = audit.body.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'platform.team.invited',
        'platform.team.role_changed',
        'platform.team.deactivated',
      ]),
    );
    const changed = audit.body.items.find(
      (i: { action: string }) => i.action === 'platform.team.role_changed',
    );
    expect(changed.before).toEqual({ role: 'platform_support' });
    expect(changed.member.email).toBe(SUPER);
  });

  it('ninguém desativa a si mesmo nem tira o último superadmin', async () => {
    const team = await (await h.as(SUPER)).get('/v1/platform/team').expect(200);
    const me = team.body.items.find((m: { email: string }) => m.email === SUPER);
    await (
      await h.as(SUPER)
    )
      .post(`/v1/platform/team/${me.id}/deactivate`, { reason: 'Tentando sair sozinho' })
      .expect(409);
    const res = await (
      await h.as(SUPER)
    )
      .post(`/v1/platform/team/${me.id}/role`, {
        role: 'platform_support',
        reason: 'Tentando rebaixar o único superadmin',
      })
      .expect(409);
    expect(res.body.detail).toMatch(/superadministrador/);
  });
});

describe('trilha da plataforma', () => {
  it('ação sobre um órgão aparece também na trilha do órgão', async () => {
    const norte = h.db.tenants.find((t) => t.slug === 'exemplo-norte')!;
    await (
      await h.as(OPS)
    )
      .post(`/v1/platform/ai/${norte.id}/block`, { reason: 'Consumo atípico em análise' })
      .expect(201);
    const { rows } = await h.owner.query<{ actor_type: string; action: string; reason: string }>(
      `select actor_type, action, reason from core.audit_logs
       where tenant_id = $1 and action = 'platform.ai.block'`,
      [norte.id],
    );
    expect(rows).toEqual([
      { actor_type: 'platform', action: 'platform.ai.block', reason: 'Consumo atípico em análise' },
    ]);
    const audit = await (
      await h.as(SUPER)
    )
      .get(`/v1/platform/audit?tenantId=${norte.id}`)
      .expect(200);
    expect(audit.body.items[0].tenant.name).toMatch(/Norte/);
  });

  it('a cadeia confere e é imutável', async () => {
    const ok = await (await h.as(SUPER)).get('/v1/platform/audit/verify').expect(200);
    expect(ok.body.valid).toBe(true);
    expect(ok.body.checkedEvents).toBeGreaterThanOrEqual(4);

    await expect(
      h.owner.query(`update core.platform_audit_logs set reason = 'adulterado'`),
    ).rejects.toThrow(/somente de inserção/);
  });

  it('o papel de plataforma não grava direto na trilha', async () => {
    const pg = await import('pg');
    const platform = new pg.default.Pool({ connectionString: h.db.platformUrl, max: 1 });
    try {
      await expect(
        platform.query(
          `insert into core.platform_audit_logs (sequence, action, entity_type) values (0, 'x', 'y')`,
        ),
      ).rejects.toThrow(/permission denied|permissão negada/);
    } finally {
      await platform.end();
    }
  });
});

describe('limite de requisições', () => {
  it('passa do limite por minuto e recebe 429', async () => {
    let last = 200;
    for (let i = 0; i < 61; i++) {
      last = (await (await h.as(COMMERCIAL)).get('/v1/platform/me')).status;
    }
    expect(last).toBe(429);
    // Outro membro não é afetado.
    await (await h.as(OPS)).get('/v1/platform/me').expect(200);
  });
});
