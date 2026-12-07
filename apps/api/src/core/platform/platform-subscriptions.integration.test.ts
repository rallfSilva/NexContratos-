import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PlatformHarness, startPlatformHarness } from './platform-test-harness';
import { vigenciaMilestone } from './platform-subscriptions.controller';

const SUPER = 'plataforma@nexmind.invalid';
const SUPPORT = 'suporte@nexmind.invalid';
const OPS = 'operacao@nexmind.invalid';
const COMMERCIAL = 'comercial@nexmind.invalid';

let h: PlatformHarness;
let tenantId: string;
let subscriptionId: string;

const iso = (offsetDays: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

const CONTRACT = {
  planCode: 'dev-essencial',
  procurementModality: 'pregao_eletronico',
  processNumber: '0001/2026',
  contractNumber: '12/2026',
  pncpUrl: 'https://pncp.gov.br/app/contratos/00000000000000/2026/12',
  signedOn: iso(-10),
  startsOn: iso(-10),
  endsOn: iso(355),
  contractValueCents: 12_000_000,
  monthlyValueCents: 1_000_000,
  reason: 'Contrato assinado após o pregão eletrônico 3/2026',
};

beforeAll(async () => {
  h = await startPlatformHarness({ PLATFORM_MFA_REQUIRED: 'false' });
  const res = await (
    await h.as(OPS)
  )
    .post('/v1/platform/tenants', {
      name: 'Prefeitura de Teste',
      slug: 'prefeitura-assinatura',
      sphere: 'municipal',
      organization: {
        name: 'Câmara Municipal de Teste',
        legalName: 'Câmara Municipal de Teste',
        cnpj: '11.222.333/0001-81',
        kind: 'camara',
        uf: 'RR',
        city: 'Boa Vista',
      },
      planCode: 'dev-essencial',
      admin: { email: 'gabinete@prefeitura-assinatura.invalid', fullName: 'Gabinete' },
    })
    .expect(201);
  tenantId = res.body.id;
}, 180_000);

afterAll(async () => {
  await h?.close();
});

describe('planos (fase 14, entrega 2)', () => {
  it('suporte vê os planos sem preço; comercial vê preço', async () => {
    const support = await (await h.as(SUPPORT)).get('/v1/platform/plans').expect(200);
    expect(support.body.items[0]).toMatchObject({ priceCents: null, pricesVisible: false });
    expect(support.body.modules.length).toBeGreaterThan(5);
    const commercial = await (await h.as(COMMERCIAL)).get('/v1/platform/plans').expect(200);
    expect(commercial.body.items[0].pricesVisible).toBe(true);
  });

  it('só quem gerencia planos cria plano, com módulos válidos', async () => {
    const plan = {
      code: 'gestao-basica',
      name: 'Gestão básica',
      priceCents: 150_000,
      billingPeriod: 'mensal',
      trialDays: 15,
      maxUsers: 10,
      modules: ['contracts.core', 'contracts.registry'],
      reason: 'Plano de entrada para câmaras pequenas',
    };
    await (await h.as(SUPPORT)).post('/v1/platform/plans', plan).expect(403);
    await (
      await h.as(COMMERCIAL)
    )
      .post('/v1/platform/plans', { ...plan, modules: ['contracts.nao_existe'] })
      .expect(422);
    const res = await (await h.as(COMMERCIAL)).post('/v1/platform/plans', plan).expect(201);
    expect(res.body).toMatchObject({ code: 'gestao-basica', priceCents: 150_000, trialDays: 15 });
    expect(res.body.modules).toEqual(['contracts.core', 'contracts.registry']);
    await (await h.as(COMMERCIAL)).post('/v1/platform/plans', plan).expect(409);
  });
});

describe('assinatura como espelho da contratação', () => {
  it('o cliente novo nasce em avaliação, com prazo e retrato dos termos', async () => {
    const res = await (await h.as(SUPPORT)).get(`/v1/platform/tenants/${tenantId}/subscription`);
    expect(res.status).toBe(200);
    expect(res.body.current).toMatchObject({ status: 'trial', endsOn: iso(30) });
    expect(res.body.current.terms).toMatchObject({ planCode: 'dev-essencial', maxUsers: 25 });
    expect(res.body.events.map((e: { kind: string }) => e.kind)).toEqual(['created']);
  });

  it('registra a contratação, encerra a avaliação e grava o histórico e a trilha', async () => {
    await (
      await h.as(SUPPORT)
    )
      .post(`/v1/platform/tenants/${tenantId}/subscriptions`, CONTRACT)
      .expect(403);
    const res = await (
      await h.as(COMMERCIAL)
    )
      .post(`/v1/platform/tenants/${tenantId}/subscriptions`, CONTRACT)
      .expect(201);
    subscriptionId = res.body.id;
    expect(res.body).toMatchObject({
      status: 'active',
      contractNumber: '12/2026',
      procurementModality: 'pregao_eletronico',
      contractValueCents: 12_000_000,
      milestone: null,
    });
    const { rows } = await h.owner.query(
      `select status from core.subscriptions where tenant_id = $1 order by created_at`,
      [tenantId],
    );
    expect(rows.map((r) => r.status)).toEqual(['ended', 'active']);
    const audit = await h.owner.query(
      `select action from core.audit_logs where tenant_id = $1 and actor_type = 'platform'
       and action = 'platform.subscription.created'`,
      [tenantId],
    );
    expect(audit.rows).toHaveLength(1);
    // Um segundo contrato não substitui o vigente: o caminho é aditivo ou troca de plano.
    await (
      await h.as(COMMERCIAL)
    )
      .post(`/v1/platform/tenants/${tenantId}/subscriptions`, CONTRACT)
      .expect(409);
  });

  it('esconde valores de quem não pode ver preços', async () => {
    const res = await (await h.as(SUPPORT)).get(`/v1/platform/tenants/${tenantId}/subscription`);
    expect(res.body.pricesVisible).toBe(false);
    expect(res.body.current).toMatchObject({ contractValueCents: null, monthlyValueCents: null });
    expect(res.body.current.contractNumber).toBe('12/2026');
    expect(res.body.events[0].contractValueCents).toBeNull();
  });

  it('vigência vencida sem aditivo vira "em regularização" sem suspender o órgão', async () => {
    await h.owner.query(
      `update core.subscriptions set starts_on = $2, ends_on = $3 where id = $1`,
      [subscriptionId, iso(-400), iso(-1)],
    );
    const app = new pg.Client({ connectionString: h.db.appUrl });
    await app.connect();
    try {
      const { rows } = await app.query('select core.subscriptions_mark_expired() as n');
      expect(rows[0].n).toBe(1);
      // Rodar de novo no mesmo dia não duplica nada.
      expect((await app.query('select core.subscriptions_mark_expired() as n')).rows[0].n).toBe(0);
      // A aplicação dos órgãos não escreve no registro da NexMind.
      await expect(
        app.query(
          `insert into core.subscription_invoices (tenant_id, subscription_id, invoice_number,
             competence, amount_cents, issued_on, due_on) values ($1, $2, 'x', current_date, 1,
             current_date, current_date)`,
          [tenantId, subscriptionId],
        ),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
    const detail = await (await h.as(OPS)).get(`/v1/platform/tenants/${tenantId}/subscription`);
    expect(detail.body.current).toMatchObject({ status: 'irregular', milestone: 'expired' });
    expect(detail.body.events[0]).toMatchObject({ kind: 'status_changed', author: null });
    const tenant = await h.owner.query('select status from core.tenants where id = $1', [tenantId]);
    expect(tenant.rows[0].status).toBe('implementation');
    // Voltar a "ativa" com a vigência vencida exige o aditivo.
    await (
      await h.as(OPS)
    )
      .post(`/v1/platform/subscriptions/${subscriptionId}/status`, {
        status: 'active',
        reason: 'Tentativa de reativar sem aditivo',
      })
      .expect(409);
  });

  it('aditivo de prorrogação estende a vigência e regulariza a assinatura', async () => {
    const res = await (
      await h.as(COMMERCIAL)
    )
      .post(`/v1/platform/subscriptions/${subscriptionId}/amendments`, {
        amendmentKind: 'prorrogacao',
        termNumber: '1º Termo Aditivo',
        signedOn: iso(0),
        endsOn: iso(80),
        contractValueCents: 13_000_000,
        reason: 'Prorrogação por mais 12 meses com reajuste pelo IPCA',
      })
      .expect(201);
    expect(res.body).toMatchObject({
      status: 'active',
      endsOn: iso(80),
      contractValueCents: 13_000_000,
      milestone: 90,
    });
    const events = await h.owner.query(
      `select kind, amendment_kind, term_number from core.subscription_events
       where subscription_id = $1 order by created_at desc limit 1`,
      [subscriptionId],
    );
    expect(events.rows[0]).toMatchObject({ kind: 'amendment', amendment_kind: 'prorrogacao' });
    // O histórico é só de inserção, até para o superusuário.
    await expect(
      h.owner.query(`update core.subscription_events set reason = 'x' where subscription_id = $1`, [
        subscriptionId,
      ]),
    ).rejects.toThrow();
  });

  it('nota fiscal: vencimento pelo prazo, atraso calculado e pagamento informado', async () => {
    const commercial = await h.as(COMMERCIAL);
    const res = await commercial
      .post(`/v1/platform/subscriptions/${subscriptionId}/invoices`, {
        invoiceNumber: 'NF 101',
        competence: iso(-60),
        amountCents: 1_000_000,
        issuedOn: iso(-45),
        commitmentNumber: '2026NE000123',
      })
      .expect(201);
    const invoiceId = res.body.id;
    await commercial
      .post(`/v1/platform/subscriptions/${subscriptionId}/invoices`, {
        invoiceNumber: 'NF 101',
        competence: iso(-60),
        amountCents: 1_000_000,
        issuedOn: iso(-45),
      })
      .expect(409);

    const attention = await (await h.as(SUPPORT)).get('/v1/platform/subscriptions/attention');
    const late = attention.body.overdueInvoices.find(
      (i: { invoiceId: string }) => i.invoiceId === invoiceId,
    );
    expect(late).toMatchObject({ daysLate: 15, amountCents: null });
    expect(
      attention.body.expiring.find((e: { tenantId: string }) => e.tenantId === tenantId),
    ).toMatchObject({ milestone: 90 });

    await commercial
      .patch(`/v1/platform/invoices/${invoiceId}`, {
        paidOn: iso(-2),
        reason: 'Pagamento confirmado no extrato bancário',
      })
      .expect(200);
    const detail = await commercial.get(`/v1/platform/tenants/${tenantId}/subscription`);
    expect(detail.body.invoices[0]).toMatchObject({
      status: 'paid',
      competence: iso(-60).slice(0, 8) + '01',
    });
    expect(detail.body.invoices[0].amountCents).toBe(1_000_000);
  });

  it('troca de plano atualiza termos e módulos; editar o plano não mexe na assinatura', async () => {
    const ops = await h.as(OPS);
    await ops
      .post(`/v1/platform/subscriptions/${subscriptionId}/change-plan`, {
        planCode: 'dev-profissional',
        reason: 'Aditivo de acréscimo incluiu a fiscalização',
      })
      .expect(201);
    const mods = async () =>
      (
        await h.owner.query(
          `select pm.code from core.tenant_modules tm join core.product_modules pm on pm.id = tm.product_module_id
           where tm.tenant_id = $1 and tm.source = 'plan' order by pm.code`,
          [tenantId],
        )
      ).rows.map((r) => r.code);
    expect(await mods()).toContain('contracts.inspection');

    await (
      await h.as(COMMERCIAL)
    )
      .patch('/v1/platform/plans/dev-profissional', {
        maxUsers: 150,
        reason: 'Novo limite comercial do plano',
      })
      .expect(200);
    let detail = await ops.get(`/v1/platform/tenants/${tenantId}/subscription`);
    expect(detail.body.current.terms.maxUsers).toBe(100);

    await ops
      .post(`/v1/platform/subscriptions/${subscriptionId}/apply-terms`, {
        reason: 'Órgão aceitou os novos termos do plano',
      })
      .expect(201);
    detail = await ops.get(`/v1/platform/tenants/${tenantId}/subscription`);
    expect(detail.body.current.terms.maxUsers).toBe(150);
    expect(detail.body.events.map((e: { kind: string }) => e.kind).slice(0, 2)).toEqual([
      'terms_applied',
      'plan_changed',
    ]);
  });

  it('módulo adicional e limite extra, com motivo, sem tocar no plano', async () => {
    const ops = await h.as(OPS);
    await ops
      .put(`/v1/platform/tenants/${tenantId}/addons/contracts.core`, {
        enabled: true,
        reason: 'Tentativa sobre módulo do plano',
      })
      .expect(409);
    await ops
      .put(`/v1/platform/tenants/${tenantId}/addons/contracts.transparency`, {
        enabled: true,
        validUntil: iso(30),
        reason: 'Avaliação do portal de transparência',
      })
      .expect(200);
    await ops
      .put(`/v1/platform/tenants/${tenantId}/limits/users`, {
        value: 200,
        reason: 'Acréscimo de usuários pelo 2º termo aditivo',
      })
      .expect(200);
    let detail = await ops.get(`/v1/platform/tenants/${tenantId}/subscription`);
    expect(detail.body.addons).toEqual([
      expect.objectContaining({
        code: 'contracts.transparency',
        enabled: true,
        validUntil: iso(30),
      }),
    ]);
    expect(detail.body.limits).toEqual([{ code: 'users', value: 200 }]);
    await ops
      .put(`/v1/platform/tenants/${tenantId}/limits/users`, {
        value: null,
        reason: 'Volta a valer o limite do plano',
      })
      .expect(200);
    detail = await ops.get(`/v1/platform/tenants/${tenantId}/subscription`);
    expect(detail.body.limits).toEqual([]);
    await (
      await h.as(SUPPORT)
    )
      .put(`/v1/platform/tenants/${tenantId}/limits/users`, { value: 5, reason: 'suporte tenta' })
      .expect(403);
  });

  it('cancelamento encerra a assinatura e libera um novo contrato', async () => {
    const ops = await h.as(SUPER);
    await ops
      .post(`/v1/platform/subscriptions/${subscriptionId}/status`, {
        status: 'cancelled',
        reason: 'Rescisão amigável do contrato 12/2026',
      })
      .expect(201);
    await ops
      .post(`/v1/platform/subscriptions/${subscriptionId}/status`, {
        status: 'active',
        reason: 'Assinatura cancelada não volta',
      })
      .expect(409);
    await ops
      .post(`/v1/platform/tenants/${tenantId}/subscriptions`, {
        ...CONTRACT,
        contractNumber: '30/2027',
        reason: 'Nova contratação por dispensa após a rescisão',
        procurementModality: 'dispensa',
      })
      .expect(201);
  });
});

describe('marcos de vigência', () => {
  it('usa o maior marco já alcançado', () => {
    expect(vigenciaMilestone(200)).toBeNull();
    expect(vigenciaMilestone(120)).toBe(120);
    expect(vigenciaMilestone(95)).toBe(120);
    expect(vigenciaMilestone(61)).toBe(90);
    expect(vigenciaMilestone(30)).toBe(30);
    expect(vigenciaMilestone(0)).toBe(30);
    expect(vigenciaMilestone(-1)).toBe('expired');
  });
});
