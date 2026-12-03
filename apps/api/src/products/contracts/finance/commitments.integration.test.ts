import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 06, entrega 2: empenhos e movimentos. */
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';

let t: InspectionTestApp;
let limpeza = '';
let merenda = '';
let manutencao = '';

beforeAll(async () => {
  t = await startInspectionTestApp();
  limpeza = await t.contractOf('001/2026');
  merenda = await t.contractOf('014/2026');
  manutencao = await t.contractOf('031/2025');
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

const base = {
  issuedOn: '2026-02-10',
  kind: 'global',
  expenseNature: '3.3.90.37',
  fundingSource: '1500 - Recursos não vinculados',
  programWork: '04.122.0001.2001',
};

describe('empenhos', () => {
  let id = '';

  it('o financeiro registra o empenho com o valor inicial; o saldo vem dos movimentos', async () => {
    const res = await t.post(FINANCEIRO, `/v1/contracts/${limpeza}/commitments`, {
      ...base,
      number: '2026NE000101',
      initialAmount: '120000.00',
    });
    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual([]);
    id = res.body.id;

    const detail = await t.get(FINANCEIRO, `/v1/commitments/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      number: '2026NE000101',
      year: 2026,
      kind: 'global',
      rpStatus: 'nao_inscrito',
      balance: {
        initialAmount: '120000.00',
        committedAmount: '120000.00',
        availableAmount: '120000.00',
        status: 'ativo',
      },
    });
    expect(detail.body.movements).toHaveLength(1);
    expect(detail.body.movements[0]).toMatchObject({ kind: 'inicial', amount: '120000.00' });
    expect(detail.body.disclaimer).toMatch(/sistema contábil/);

    const timeline = await t.get(FINANCEIRO, `/v1/contracts/${limpeza}/events`);
    expect(
      timeline.body.items.some((e: { type: string }) => e.type === 'commitment_registered'),
    ).toBe(true);
  });

  it('número repetido na entidade e no exercício é recusado; natureza da despesa é validada', async () => {
    const dup = await t.post(FINANCEIRO, `/v1/contracts/${limpeza}/commitments`, {
      ...base,
      number: '2026NE000101',
      initialAmount: '10.00',
    });
    expect(dup.status).toBe(409);
    const bad = await t.post(FINANCEIRO, `/v1/contracts/${limpeza}/commitments`, {
      ...base,
      number: '2026NE000102',
      expenseNature: '339037',
      initialAmount: '10.00',
    });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0].field).toBe('expenseNature');
  });

  it('quem não é do financeiro não registra empenho', async () => {
    const res = await t.post(FISCAL, `/v1/contracts/${merenda}/commitments`, {
      ...base,
      number: '2026NE000900',
      initialAmount: '10.00',
    });
    expect(res.status).toBe(403);
  });

  it('reforço, anulação limitada ao saldo, estorno exato e anulação total calculada', async () => {
    const reforco = await t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
      kind: 'reforco',
      amount: '30000.00',
      movedOn: '2026-05-02',
      documentNumber: '2026NE000101-R1',
      justification: 'Reforço para cobrir o segundo semestre',
    });
    expect(reforco.status).toBe(201);

    const semValor = await t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
      kind: 'anulacao_parcial',
      movedOn: '2026-05-03',
      justification: 'Anulação sem valor informado',
    });
    expect(semValor.status).toBe(422);

    const demais = await t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
      kind: 'anulacao_parcial',
      amount: '150000.01',
      movedOn: '2026-05-03',
      justification: 'Anulação maior que o saldo',
    });
    expect(demais.status).toBe(422);
    expect(demais.body.errors[0].field).toBe('amount');

    const anulacao = await t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
      kind: 'anulacao_parcial',
      amount: '5000.00',
      movedOn: '2026-05-04',
      justification: 'Redução do número de postos',
    });
    expect(anulacao.status).toBe(201);

    const estorno = await t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
      kind: 'estorno',
      reversesMovementId: anulacao.body.id,
      movedOn: '2026-05-05',
      justification: 'Anulação lançada no empenho errado',
    });
    expect(estorno.status).toBe(201);
    const denovo = await t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
      kind: 'estorno',
      reversesMovementId: anulacao.body.id,
      movedOn: '2026-05-05',
      justification: 'Segundo estorno do mesmo movimento',
    });
    expect(denovo.status).toBe(422);

    let detail = await t.get(FINANCEIRO, `/v1/commitments/${id}`);
    expect(detail.body.balance).toMatchObject({
      reinforcements: '30000.00',
      annulments: '5000.00',
      reversals: '5000.00',
      committedAmount: '150000.00',
      availableAmount: '150000.00',
    });
    const annulled = detail.body.movements.find((m: { id: string }) => m.id === anulacao.body.id);
    expect(annulled.reversedBy).toBe(estorno.body.id);

    const total = await t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
      kind: 'anulacao_total',
      movedOn: '2026-12-01',
      justification: 'Encerramento do exercício sem execução',
    });
    expect(total.status).toBe(201);
    detail = await t.get(FINANCEIRO, `/v1/commitments/${id}`);
    expect(detail.body.balance).toMatchObject({ committedAmount: '0.00', status: 'anulado' });
    const again = await t.post(FINANCEIRO, `/v1/commitments/${id}/movements`, {
      kind: 'anulacao_total',
      movedOn: '2026-12-02',
      justification: 'Nova anulação total do empenho',
    });
    expect(again.status).toBe(409);
  });

  it('a mesma chave de idempotência devolve o mesmo movimento', async () => {
    const created = await t.post(FINANCEIRO, `/v1/contracts/${limpeza}/commitments`, {
      ...base,
      number: '2026NE000103',
      initialAmount: '1000.00',
    });
    const headers = { 'Idempotency-Key': 'reforco-ne103-0001' };
    const body = {
      kind: 'reforco',
      amount: '10.00',
      movedOn: '2026-05-02',
      justification: 'Reforço enviado duas vezes',
    };
    const a = await t.post(
      FINANCEIRO,
      `/v1/commitments/${created.body.id}/movements`,
      body,
      headers,
    );
    const b = await t.post(
      FINANCEIRO,
      `/v1/commitments/${created.body.id}/movements`,
      body,
      headers,
    );
    expect(a.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    const detail = await t.get(FINANCEIRO, `/v1/commitments/${created.body.id}`);
    expect(detail.body.balance.committedAmount).toBe('1010.00');
  });

  it('alteração cadastral exige motivo e entra no histórico; restos a pagar só com data', async () => {
    const noReason = await t.patch(FINANCEIRO, `/v1/commitments/${id}`, {
      fundingSource: '1501',
    });
    expect(noReason.status).toBe(422);
    const noDate = await t.patch(FINANCEIRO, `/v1/commitments/${id}`, {
      rpStatus: 'processado',
      reason: 'Inscrição em restos a pagar informada pela contabilidade',
    });
    expect(noDate.status).toBe(422);
    const ok = await t.patch(FINANCEIRO, `/v1/commitments/${id}`, {
      fundingSource: '1501 - Outros recursos',
      reason: 'Fonte corrigida conforme a nota de empenho',
    });
    expect(ok.status).toBe(200);
    const detail = await t.get(FINANCEIRO, `/v1/commitments/${id}`);
    expect(detail.body.fundingSource).toBe('1501 - Outros recursos');
    expect(detail.body.history.at(-1)).toMatchObject({
      action: 'updated',
      reason: 'Fonte corrigida conforme a nota de empenho',
    });
  });

  it('empenhado acima do valor do contrato: aviso; nota de empenho como instrumento: recusa', async () => {
    const warn = await t.post(FINANCEIRO, `/v1/contracts/${limpeza}/commitments`, {
      ...base,
      number: '2026NE000104',
      initialAmount: '480000.00',
    });
    expect(warn.status).toBe(201);
    expect(warn.body.warnings[0]).toMatch(/passa do valor atualizado/);

    await t.owner.query(
      `update contracts.contracts set instrument_type = 'nota_empenho' where id = $1`,
      [manutencao],
    );
    const refused = await t.post(FINANCEIRO, `/v1/contracts/${manutencao}/commitments`, {
      ...base,
      issuedOn: '2025-03-01',
      number: '2025NE000050',
      initialAmount: '95000.01',
    });
    expect(refused.status).toBe(422);
    const accepted = await t.post(FINANCEIRO, `/v1/contracts/${manutencao}/commitments`, {
      ...base,
      issuedOn: '2025-03-01',
      number: '2025NE000050',
      initialAmount: '95000.00',
    });
    expect(accepted.status).toBe(201);
    expect(accepted.body.warnings).toEqual([]);
  });

  it('listagem com filtros; o fiscal vê só os empenhos dos contratos em que está designado', async () => {
    const m = await t.post(FINANCEIRO, `/v1/contracts/${merenda}/commitments`, {
      ...base,
      number: '2026NE000200',
      initialAmount: '50000.00',
    });
    expect(m.status).toBe(201);

    const all = await t.get(JURIDICO, '/v1/commitments?year=2026');
    expect(all.status).toBe(200);
    expect(all.body.items.length).toBeGreaterThanOrEqual(4);
    const byContract = await t.get(FINANCEIRO, `/v1/commitments?contractId=${merenda}`);
    expect(byContract.body.items.map((i: { number: string }) => i.number)).toEqual([
      '2026NE000200',
    ]);
    const annulled = await t.get(FINANCEIRO, '/v1/commitments?status=anulado');
    expect(annulled.body.items.map((i: { number: string }) => i.number)).toContain('2026NE000101');
    const search = await t.get(FINANCEIRO, '/v1/commitments?q=NE000104');
    expect(search.body.items).toHaveLength(1);

    const fiscal = await t.get(FISCAL, '/v1/commitments');
    expect(fiscal.body.items.map((i: { contract: { id: string } }) => i.contract.id)).toEqual([
      merenda,
    ]);
    const hidden = await t.get(FISCAL, `/v1/commitments/${id}`);
    expect(hidden.status).toBe(404);

    // a área de contratos consulta, mas não registra movimento
    const read = await t.get(CONTRATOS, `/v1/commitments/${id}`);
    expect(read.status).toBe(200);
    const move = await t.post(CONTRATOS, `/v1/commitments/${m.body.id}/movements`, {
      kind: 'reforco',
      amount: '1.00',
      movedOn: '2026-05-02',
      justification: 'Tentativa sem permissão',
    });
    expect(move.status).toBe(403);
  });
});
