import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Pendências da fase 06 (fase 07, entrega 0):
 * - concorrência pela API: duas requisições simultâneas que, juntas, passariam do saldo;
 * - isolamento entre órgãos nas rotas do financeiro, como o teste da fase 03 faz no cadastro.
 */
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const LIQUIDANTE = 'controle@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const REASON = 'Tentativa registrada pelo teste de isolamento';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let merenda = '';
let seq = 0;

async function grantRole(tenantSlug: string, email: string, roleCode: string) {
  await t.owner.query(
    `insert into core.user_roles (tenant_id, membership_id, role_id)
     select m.tenant_id, m.id, r.id
     from core.memberships m
     join core.users u on u.id = m.user_id
     join core.tenants tn on tn.id = m.tenant_id
     join core.roles r on r.tenant_id = m.tenant_id and r.code = $3
     where tn.slug = $1 and u.email = $2
     on conflict do nothing`,
    [tenantSlug, email, roleCode],
  );
}

async function commitment(amount: string) {
  seq += 1;
  const res = await t.post(FINANCEIRO, `/v1/contracts/${merenda}/commitments`, {
    number: `2026NE0${String(700 + seq).padStart(5, '0')}`,
    issuedOn: '2026-03-01',
    kind: 'global',
    initialAmount: amount,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

async function attestedInvoice(gross: string) {
  seq += 1;
  const res = await t.post(FINANCEIRO, `/v1/contracts/${merenda}/invoices`, {
    kind: 'nfe',
    number: String(7000 + seq),
    issuedOn: '2026-11-01',
    receivedOn: '2026-11-02',
    grossAmount: gross,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.id as string;
  for (const action of ['iniciar_conferencia', 'enviar_atesto']) {
    await t.post(FINANCEIRO, `/v1/invoices/${id}/actions`, { action });
  }
  const attest = await t.post(FISCAL, `/v1/invoices/${id}/attest`, {
    decision: 'atestar',
    opinion: 'Atesto o recebimento dos gêneros.',
  });
  expect(attest.status, JSON.stringify(attest.body)).toBe(201);
  return id;
}

async function liquidation(invoiceId: string, commitmentId: string, gross: string) {
  seq += 1;
  const res = await t.post(LIQUIDANTE, `/v1/invoices/${invoiceId}/liquidations`, {
    commitmentId,
    documentNumber: `NL-7${seq}`,
    liquidatedOn: '2026-11-10',
    grossAmount: gross,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

/** Exatamente uma das duas respostas passou; a outra foi recusada pelo limite. */
function oneWins(statuses: number[]) {
  expect([...statuses].sort()).toEqual([201, 422]);
}

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  // segundo servidor do financeiro: quem registra a nota não liquida
  await grantRole('exemplo-norte', LIQUIDANTE, 'finance');
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('concorrência pela API', () => {
  it('duas anulações simultâneas no mesmo empenho: só uma passa', async () => {
    const id = await commitment('1000.00');
    const annul = (n: number) =>
      t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
        kind: 'anulacao_parcial',
        amount: '600.00',
        movedOn: '2026-05-04',
        justification: `Anulação concorrente número ${n}`,
      });
    const results = await Promise.all([annul(1), annul(2)]);
    oneWins(results.map((r) => r.status));
    const detail = await t.get(FINANCEIRO, `/v1/commitments/${id}`);
    expect(detail.body.balance).toMatchObject({
      annulments: '600.00',
      committedAmount: '400.00',
    });
  });

  it('duas liquidações simultâneas contra o mesmo empenho: o saldo não fica negativo', async () => {
    const id = await commitment('1000.00');
    const a = await attestedInvoice('600.00');
    const b = await attestedInvoice('600.00');
    const settle = (invoiceId: string, n: number) =>
      t.post(LIQUIDANTE, `/v1/invoices/${invoiceId}/liquidations`, {
        commitmentId: id,
        documentNumber: `NL-CONC-${n}`,
        liquidatedOn: '2026-11-10',
        grossAmount: '600.00',
      });
    const results = await Promise.all([settle(a, 1), settle(b, 2)]);
    oneWins(results.map((r) => r.status));
    const detail = await t.get(FINANCEIRO, `/v1/commitments/${id}`);
    expect(detail.body.balance).toMatchObject({
      liquidatedAmount: '600.00',
      availableAmount: '400.00',
    });
  });

  it('dois pagamentos simultâneos da mesma liquidação: não paga mais que o liquidado', async () => {
    const id = await commitment('1000.00');
    const invoice = await attestedInvoice('1000.00');
    const liq = await liquidation(invoice, id, '1000.00');
    const pay = (n: number) =>
      t.post(FINANCEIRO, `/v1/liquidations/${liq}/payments`, {
        documentNumber: `OB-CONC-${n}`,
        paidOn: '2026-11-20',
        netAmount: '600.00',
        outOfOrderReason: 'Teste de concorrência: a ordem cronológica não está em análise.',
      });
    const results = await Promise.all([pay(1), pay(2)]);
    oneWins(results.map((r) => r.status));
    const detail = await t.get(FINANCEIRO, `/v1/liquidations/${liq}`);
    expect(detail.body).toMatchObject({ paidAmount: '600.00', toPayAmount: '400.00' });
  });

  it('a mesma chave de idempotência enviada duas vezes ao mesmo tempo grava um só movimento', async () => {
    const id = await commitment('1000.00');
    const headers = { 'Idempotency-Key': 'conc-reforco-0001' };
    const body = {
      kind: 'reforco',
      amount: '10.00',
      movedOn: '2026-05-02',
      justification: 'Reforço enviado duas vezes ao mesmo tempo',
    };
    const results = await Promise.all([
      t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, body, headers),
      t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, body, headers),
    ]);
    // a segunda devolve o mesmo movimento ou, se chegou durante a primeira, um conflito
    const ok = results.filter((r) => r.status === 201);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(new Set(ok.map((r) => r.body.id)).size).toBe(1);
    for (const r of results) expect([201, 409]).toContain(r.status);
    const detail = await t.get(FINANCEIRO, `/v1/commitments/${id}`);
    expect(detail.body.balance.reinforcements).toBe('10.00');
  });
});

describe('arquivos do financeiro', () => {
  let fileId = '';

  it('quem registra a nota envia o arquivo; quem não registra recebe 403', async () => {
    const denied = await t.upload(
      FISCAL,
      `/v1/contracts/${merenda}/finance/files`,
      { purpose: 'nota_fiscal' },
      { buf: PDF, name: 'nota.pdf' },
    );
    expect(denied.status).toBe(403);
    const bad = await t.upload(
      FINANCEIRO,
      `/v1/contracts/${merenda}/finance/files`,
      { purpose: 'nota_fiscal' },
      { buf: Buffer.from('texto qualquer'), name: 'nota.txt' },
    );
    expect(bad.status).toBe(422);
    const res = await t.upload(
      FINANCEIRO,
      `/v1/contracts/${merenda}/finance/files`,
      { purpose: 'nota_fiscal' },
      { buf: PDF, name: 'nota.pdf' },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ name: 'nota.pdf' });
    expect(res.body.sha256).toMatch(/^[0-9a-f]{64}$/);
    fileId = res.body.fileId;
  });

  it('arquivo ainda não citado por nenhum registro não é baixado', async () => {
    const res = await t.get(FINANCEIRO, `/v1/finance/files/${fileId}`);
    expect(res.status).toBe(404);
  });

  it('a nota guarda o arquivo e quem vê o contrato baixa', async () => {
    seq += 1;
    const inv = await t.post(FINANCEIRO, `/v1/contracts/${merenda}/invoices`, {
      kind: 'nfe',
      number: String(7000 + seq),
      issuedOn: '2026-11-01',
      receivedOn: '2026-11-02',
      grossAmount: '10.00',
      fileId,
    });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const detail = await t.get(FINANCEIRO, `/v1/invoices/${inv.body.id}`);
    expect(detail.body.fileId).toBe(fileId);
    const file = await t.get(FINANCEIRO, `/v1/finance/files/${fileId}`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(Buffer.from(file.body).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('outro órgão não baixa nem envia arquivo no contrato do Norte', async () => {
    await t.owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source, enabled)
       select tn.id, pm.id, 'addon', true
       from core.tenants tn, core.product_modules pm
       where tn.slug = 'exemplo-sul' and pm.code = 'contracts.finance'
       on conflict (tenant_id, product_module_id) do update set enabled = true`,
    );
    await grantRole('exemplo-sul', SUL_ADMIN, 'finance');
    const get = await t.get(SUL_ADMIN, `/v1/finance/files/${fileId}`);
    expect(get.status).toBe(404);
    const up = await t.upload(
      SUL_ADMIN,
      `/v1/contracts/${merenda}/finance/files`,
      { purpose: 'pagamento' },
      { buf: PDF, name: 'x.pdf' },
    );
    expect(up.status).toBe(404);
  });
});

describe('isolamento entre órgãos no financeiro', () => {
  const ids = {} as Record<
    'commitment' | 'invoice' | 'liquidation' | 'payment' | 'glosa' | 'withholdingType',
    string
  >;

  /** Retrato das linhas financeiras do Norte que as tentativas poderiam ter alterado. */
  async function northFinance(): Promise<string> {
    const { rows } = await t.owner.query<{ fp: string }>(
      `select md5(string_agg(x, '|' order by x)) as fp from (
         select 'e' || id || updated_at from contracts.commitments where tenant_id = $1
         union all select 'm' || id from contracts.commitment_movements where tenant_id = $1
         union all select 'n' || id || status || updated_at from contracts.invoices where tenant_id = $1
         union all select 'l' || id || status || updated_at from contracts.liquidations where tenant_id = $1
         union all select 'p' || id || status || updated_at from contracts.payments where tenant_id = $1
         union all select 'g' || id || status || updated_at from contracts.glosas where tenant_id = $1
         union all select 'w' || id || name || updated_at from contracts.withholding_types where tenant_id = $1
       ) t(x)`,
      [
        (await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`))
          .id,
      ],
    );
    return rows[0]!.fp;
  }

  beforeAll(async () => {
    // O Sul ganha o módulo financeiro e o perfil financeiro: assim a recusa vem do
    // isolamento entre órgãos, e não do plano ou da falta de permissão.
    await t.owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source, enabled)
       select tn.id, pm.id, 'addon', true
       from core.tenants tn, core.product_modules pm
       where tn.slug = 'exemplo-sul' and pm.code = 'contracts.finance'
       on conflict (tenant_id, product_module_id) do update set enabled = true`,
    );
    await grantRole('exemplo-sul', SUL_ADMIN, 'finance');
    await grantRole('exemplo-sul', SUL_ADMIN, 'contract_manager');

    ids.commitment = await commitment('5000.00');
    ids.invoice = await attestedInvoice('1000.00');
    ids.liquidation = await liquidation(ids.invoice, ids.commitment, '900.00');
    const pay = await t.post(FINANCEIRO, `/v1/liquidations/${ids.liquidation}/payments`, {
      documentNumber: 'OB-ISO-1',
      paidOn: '2026-11-20',
      netAmount: '100.00',
      outOfOrderReason: 'Teste de isolamento: a ordem cronológica não está em análise.',
    });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    ids.payment = pay.body.id;
    const glosa = await t.post(FISCAL, `/v1/contracts/${merenda}/glosas`, {
      invoiceId: ids.invoice,
      reason: 'Gêneros entregues fora da especificação contratada.',
      amount: '50.00',
    });
    expect(glosa.status, JSON.stringify(glosa.body)).toBe(201);
    ids.glosa = glosa.body.id;
    const types = await t.get(FINANCEIRO, '/v1/finance/withholding-types');
    ids.withholdingType = types.body.items[0].id;
  });

  it('a recusa não vem do plano: o Sul acessa o próprio financeiro', async () => {
    const res = await t.get(SUL_ADMIN, '/v1/commitments');
    expect(res.status).toBe(200);
  });

  const reads: [string, () => string][] = [
    ['saldos do contrato', () => `/v1/contracts/${merenda}/finance`],
    ['empenho', () => `/v1/commitments/${ids.commitment}`],
    ['nota fiscal', () => `/v1/invoices/${ids.invoice}`],
    ['liquidação', () => `/v1/liquidations/${ids.liquidation}`],
    ['pagamento', () => `/v1/payments/${ids.payment}`],
    ['glosa', () => `/v1/glosas/${ids.glosa}`],
  ];

  it.each(reads)('outro órgão não lê: %s', async (_name, url) => {
    const res = await t.get(SUL_ADMIN, url());
    expect(res.status).toBe(404);
  });

  it('as listas e o painel do outro órgão não trazem nada do Norte', async () => {
    const lists: [string, string, string][] = [
      ['/v1/commitments', 'items', ids.commitment],
      [`/v1/invoices`, 'items', ids.invoice],
      ['/v1/liquidations', 'items', ids.liquidation],
      ['/v1/payments', 'items', ids.payment],
      ['/v1/glosas', 'items', ids.glosa],
      ['/v1/finance/payment-queue', 'items', ids.liquidation],
      ['/v1/finance/withholding-types', 'items', ids.withholdingType],
    ];
    for (const [url, key, id] of lists) {
      const res = await t.get(SUL_ADMIN, url);
      expect(res.status, url).toBe(200);
      expect(JSON.stringify(res.body[key] ?? res.body), url).not.toContain(id);
    }
    const dash = await t.get(SUL_ADMIN, '/v1/finance/dashboard?year=2026');
    expect(dash.status).toBe(200);
    expect(JSON.stringify(dash.body)).not.toContain(merenda);
  });

  it('outro órgão, mesmo com as permissões, não altera nada do financeiro do Norte', async () => {
    const before = await northFinance();
    const writes: [string, 'post' | 'patch', () => string, () => object][] = [
      [
        'empenho no contrato',
        'post',
        () => `/v1/contracts/${merenda}/commitments`,
        () => ({
          number: '2026NE099999',
          issuedOn: '2026-03-01',
          kind: 'global',
          initialAmount: '1.00',
        }),
      ],
      [
        'alterar empenho',
        'patch',
        () => `/v1/commitments/${ids.commitment}`,
        () => ({ notes: 'Invadido', reason: REASON }),
      ],
      [
        'movimento do empenho',
        'post',
        () => `/v1/commitments/${ids.commitment}/movements`,
        () => ({
          kind: 'anulacao_total',
          movedOn: '2026-12-01',
          justification: REASON,
        }),
      ],
      [
        'nota no contrato',
        'post',
        () => `/v1/contracts/${merenda}/invoices`,
        () => ({
          kind: 'nfe',
          number: '99999',
          issuedOn: '2026-11-01',
          receivedOn: '2026-11-01',
          grossAmount: '1.00',
        }),
      ],
      [
        'alterar nota',
        'patch',
        () => `/v1/invoices/${ids.invoice}`,
        () => ({ notes: 'Invadida', reason: REASON }),
      ],
      [
        'ação na nota',
        'post',
        () => `/v1/invoices/${ids.invoice}/actions`,
        () => ({ action: 'cancelar', notes: REASON }),
      ],
      [
        'atestar nota',
        'post',
        () => `/v1/invoices/${ids.invoice}/attest`,
        () => ({ decision: 'devolver', opinion: REASON }),
      ],
      [
        'liquidar nota',
        'post',
        () => `/v1/invoices/${ids.invoice}/liquidations`,
        () => ({
          commitmentId: ids.commitment,
          documentNumber: 'NL-INV',
          liquidatedOn: '2026-11-10',
          grossAmount: '1.00',
        }),
      ],
      [
        'estornar liquidação',
        'post',
        () => `/v1/liquidations/${ids.liquidation}/reverse`,
        () => ({ reason: REASON }),
      ],
      [
        'pagar liquidação',
        'post',
        () => `/v1/liquidations/${ids.liquidation}/payments`,
        () => ({ documentNumber: 'OB-INV', paidOn: '2026-11-20', netAmount: '1.00' }),
      ],
      [
        'estornar pagamento',
        'post',
        () => `/v1/payments/${ids.payment}/reverse`,
        () => ({ reason: REASON }),
      ],
      [
        'glosa no contrato',
        'post',
        () => `/v1/contracts/${merenda}/glosas`,
        () => ({ invoiceId: ids.invoice, reason: REASON, amount: '1.00' }),
      ],
      [
        'ação na glosa',
        'post',
        () => `/v1/glosas/${ids.glosa}/actions`,
        () => ({ action: 'indeferir', notes: REASON }),
      ],
      [
        'alterar tipo de retenção',
        'patch',
        () => `/v1/finance/withholding-types/${ids.withholdingType}`,
        () => ({ name: 'Invadido' }),
      ],
    ];
    for (const [name, method, url, body] of writes) {
      const res = await t[method](SUL_ADMIN, url(), body());
      // o recurso do outro órgão simplesmente não existe para quem chama
      expect(res.status, `${name} → ${JSON.stringify(res.body)}`).toBe(404);
    }
    expect(await northFinance()).toBe(before);
  });
});
