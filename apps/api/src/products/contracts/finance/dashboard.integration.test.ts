import request from 'supertest';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 06, entrega 6: painel, configurações, relatórios (PDF pedido e XLSX) e conferência. */
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const LIQUIDANTE = 'controle@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let commitment = '';
let invoice = '';

/** Lê um arquivo de dentro do .xlsx (ZIP com deflate). */
function unzipEntry(buf: Buffer, name: string): string | null {
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extra = buf.readUInt16LE(p + 28);
    const entry = buf.subarray(p + 30, p + 30 + nameLen).toString('utf8');
    const data = buf.subarray(p + 30 + nameLen + extra, p + 30 + nameLen + extra + size);
    if (entry === name) return inflateRawSync(data).toString('utf8');
    p += 30 + nameLen + extra + size;
  }
  return null;
}

const binary = (
  res: { on: (e: string, cb: (c?: Buffer) => void) => void },
  cb: (e: null, b: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (c) => chunks.push(c!));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  await t.owner.query(
    `insert into core.user_roles (tenant_id, membership_id, role_id)
     select m.tenant_id, m.id, r.id from core.memberships m
     join core.users u on u.id = m.user_id
     join core.tenants tn on tn.id = m.tenant_id
     join core.roles r on r.tenant_id = m.tenant_id and r.code = 'finance'
     where tn.slug = 'exemplo-norte' and u.email = $1`,
    [LIQUIDANTE],
  );
  commitment = (
    await t.post(FINANCEIRO, `/v1/contracts/${merenda}/commitments`, {
      number: '2026NE000600',
      issuedOn: '2026-03-01',
      kind: 'global',
      initialAmount: '500.00',
    })
  ).body.id;
  invoice = (
    await t.post(FINANCEIRO, `/v1/contracts/${merenda}/invoices`, {
      kind: 'nfe',
      number: '6001',
      issuedOn: '2026-11-01',
      receivedOn: '2026-11-01',
      grossAmount: '2000.00',
    })
  ).body.id;
  for (const action of ['iniciar_conferencia', 'enviar_atesto']) {
    await t.post(FINANCEIRO, `/v1/invoices/${invoice}/actions`, { action });
  }
  await t.post(FISCAL, `/v1/invoices/${invoice}/attest`, {
    decision: 'atestar',
    opinion: 'Atesto o recebimento dos gêneros.',
  });
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('painel e configurações', () => {
  it('mostra os saldos e o empenho insuficiente do exercício', async () => {
    const res = await t.get(FINANCEIRO, `/v1/finance/dashboard?year=2026&contractId=${merenda}`);
    expect(res.status).toBe(200);
    expect(res.body.year).toBe(2026);
    const c = res.body.contracts[0];
    expect(c).toMatchObject({ number: '014/2026', yearCommitted: '500.00' });
    expect(c.situations).toContain('empenho_insuficiente');
    expect(res.body.situations.empenho_insuficiente).toBe(1);
    expect(res.body.totals.committedAmount).toBe(c.balance.committedAmount);
    const only = await t.get(FINANCEIRO, '/v1/finance/dashboard?situation=regular');
    expect(only.body.contracts.map((x: { id: string }) => x.id)).not.toContain(merenda);
  });

  it('configurações: o financeiro ajusta prazos com motivo; outros perfis só leem', async () => {
    const before = await t.get(GESTOR, '/v1/finance/settings');
    expect(before.body).toMatchObject({ paymentDays: 30, queueBasis: 'liquidacao' });
    const settings = { ...before.body, paymentDays: 15, queueBasis: 'atesto' };
    expect(
      (await t.put(GESTOR, '/v1/finance/settings', { settings, reason: 'Ajuste de prazos.' }))
        .status,
    ).toBe(403);
    expect(
      (await t.put(FINANCEIRO, '/v1/finance/settings', { settings, reason: 'curto' })).status,
    ).toBe(422);
    const ok = await t.put(FINANCEIRO, '/v1/finance/settings', {
      settings,
      reason: 'Decreto municipal fixou 15 dias para pagamento.',
    });
    expect(ok.status).toBe(200);
    expect((await t.get(FINANCEIRO, '/v1/finance/settings')).body.paymentDays).toBe(15);
    // A chave tem tela própria: a rota genérica de configurações recusa.
    expect(
      (
        await t.put('admin@norte.exemplo.invalid', '/v1/settings/contratos.financeiro', {
          value: {},
          reason: 'Tentativa pela via genérica.',
        })
      ).status,
    ).not.toBe(200);
  });

  it('a retenção com conta divergente gera aviso, sem bloquear', async () => {
    const types = await t.get(FINANCEIRO, '/v1/finance/withholding-types');
    const iss = types.body.items.find((x: { code: string }) => x.code === 'iss').id;
    const res = await t.post(LIQUIDANTE, `/v1/invoices/${invoice}/liquidations`, {
      commitmentId: commitment,
      documentNumber: 'NL-6001',
      liquidatedOn: '2026-11-20',
      grossAmount: '400.00',
      withholdings: [{ withholdingTypeId: iss, baseAmount: '400.00', rate: '5', amount: '25.00' }],
    });
    expect(res.status).toBe(201);
    expect(res.body.warnings.join(' ')).toMatch(/base × alíquota dá R\$ 20,00/);
  });
});

describe('relatórios financeiros', () => {
  it('pede o PDF (fila do worker) e não mistura com os relatórios da fiscalização', async () => {
    expect(
      (await t.post(FISCAL, '/v1/finance/reports', { kind: 'financeiro_execucao' })).status,
    ).toBe(403);
    expect(
      (await t.post(FINANCEIRO, '/v1/finance/reports', { kind: 'financeiro_contrato' })).status,
    ).toBe(422);
    const res = await t.post(FINANCEIRO, '/v1/finance/reports', {
      kind: 'financeiro_contrato',
      contractId: merenda,
      year: 2026,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'pendente',
      title: 'Resumo financeiro do contrato (contrato 014/2026) · exercício 2026',
    });
    const outbox = await t.one<{ n: number }>(
      `select count(*)::int as n from core.outbox_events
       where event_type = 'contracts.report.requested' and payload->>'reportId' = $1`,
      [res.body.id],
    );
    expect(outbox.n).toBe(1);
    // Pedir de novo enquanto pendente devolve o mesmo.
    const again = await t.post(FINANCEIRO, '/v1/finance/reports', {
      kind: 'financeiro_contrato',
      contractId: merenda,
      year: 2026,
    });
    expect(again.body.id).toBe(res.body.id);
    const list = await t.get(FINANCEIRO, '/v1/finance/reports');
    expect(list.body.items.map((r: { id: string }) => r.id)).toContain(res.body.id);
    expect((await t.get(FINANCEIRO, `/v1/finance/reports/${res.body.id}/file`)).status).toBe(409);
    const inspection = await t.get(GESTOR, '/v1/inspection-reports');
    expect(inspection.body.items.map((r: { id: string }) => r.id)).not.toContain(res.body.id);
    const verify = await t.get(JURIDICO, `/v1/finance/reports/verify/${res.body.verificationCode}`);
    expect(verify.body.valid).toBe(false);
  });

  it('gera a planilha XLSX com resumo, aviso e valores numéricos', async () => {
    const res = await request(t.app.getHttpServer())
      .get(`/v1/finance/reports-xlsx?kind=financeiro_empenhos&contractId=${merenda}`)
      .set(await t.auth(FINANCEIRO))
      .buffer(true)
      .parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    const body = res.body as Buffer;
    expect(body.subarray(0, 2).toString()).toBe('PK');
    const workbook = unzipEntry(body, 'xl/workbook.xml')!;
    expect(workbook).toContain('name="Resumo"');
    expect(workbook).toContain('name="Empenhos"');
    const resumo = unzipEntry(body, 'xl/worksheets/sheet1.xml')!;
    expect(resumo).toContain('Empenhos e movimentações (contrato 014/2026)');
    expect(resumo).toContain('sistema contábil oficial');
    const empenhos = unzipEntry(body, 'xl/worksheets/sheet2.xml')!;
    expect(empenhos).toContain('2026NE000600/2026');
    expect(empenhos).toMatch(/<c r="[A-Z]+\d+" s="2"><v>500.00<\/v><\/c>/);

    expect(
      (
        await request(t.app.getHttpServer())
          .get('/v1/finance/reports-xlsx?kind=financeiro_execucao')
          .set(await t.auth(JURIDICO))
      ).status,
    ).toBe(403);
  });
});
