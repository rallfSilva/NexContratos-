import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Modelos de documento, minutas e relatórios das alterações (fase 07, entrega 6b).
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let typeId: Record<string, string> = {};

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const text = (s: string) => `${s} conforme os autos do processo.`;
const act = (email: string, id: string, body: object) =>
  t.post(email, `/v1/contract-changes/${id}/actions`, body);

async function decidedChange() {
  const items = (await t.get(CONTRATOS, `/v1/contracts/${merenda}`)).body.items;
  const arroz = items.find((i: { description: string }) => i.description === 'Arroz tipo 1');
  const res = await t.post(GESTOR, `/v1/contracts/${merenda}/changes`, {
    changeTypeId: typeId.aditivo_prazo_valor,
    origin: 'acordo',
    description: 'Prorrogação e acréscimo de arroz <urgente>',
    justification: 'Aumento do número de alunos atendidos',
    requestedOn: day(-5),
    lines: [
      { nature: 'prazo', termEndsAfter: '2028-06-30' },
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: arroz.id,
        quantityDelta: '1000',
      },
    ],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.id as string;
  for (const [stepCode, kind] of [
    ['analise_documental', 'documental'],
    ['analise_gestor', 'gestor'],
    ['analise_financeira', 'financeira'],
  ] as const) {
    await act(CONTRATOS, id, { action: 'encaminhar', stepCode, text: text('Encaminho') });
    await act(CONTRATOS, id, { action: 'manifestar', opinionKind: kind, text: text('De acordo') });
  }
  await act(CONTRATOS, id, { action: 'enviar_decisao', text: text('À decisão') });
  const ok = await act(PREFEITO, id, {
    action: 'decidir',
    decision: 'deferido',
    text: text('Defiro'),
  });
  expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  return id;
}

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  const types = await t.get(CONTRATOS, '/v1/contract-change-types');
  typeId = Object.fromEntries(
    (types.body.items as { code: string; id: string }[]).map((x) => [x.code, x.id]),
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('modelos de documento', () => {
  it('lista os padrões, cria, versiona e troca o padrão; recusa conteúdo perigoso', async () => {
    const list = await t.get(CONTRATOS, '/v1/change-document-templates');
    expect(list.status).toBe(200);
    expect(list.body.items.map((x: { kind: string }) => x.kind)).toEqual(
      expect.arrayContaining(['termo_aditivo', 'apostila', 'decisao', 'parecer_tecnico']),
    );
    const fields = await t.get(CONTRATOS, '/v1/change-document-templates/fields');
    expect(fields.body.items.map((f: { key: string }) => f.key)).toContain('alteracoes.lista');

    const input = {
      kind: 'apostila',
      name: 'Apostila resumida',
      bodyHtml: '<p>Apostila {{instrumento.titulo}} do contrato {{contrato.numero}}.</p>',
    };
    expect((await t.post(CONTRATOS, '/v1/change-document-templates', input)).status).toBe(403);
    for (const bad of [
      '<p>ok</p><script>alert(1)</script>',
      '<p onclick="x()">texto do modelo</p>',
      '<img src="https://externo.invalid/x.png">',
    ]) {
      const res = await t.post(ADMIN, '/v1/change-document-templates', { ...input, bodyHtml: bad });
      expect(res.status, bad).toBe(422);
    }
    const created = await t.post(ADMIN, '/v1/change-document-templates', input);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;

    let upd = await t.patch(ADMIN, `/v1/change-document-templates/${id}`, {
      bodyHtml:
        '<p>{{instrumento.titulo}} – contrato {{contrato.numero}} – {{campo.inexistente}}</p>',
    });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.version).toBe(2);
    upd = await t.patch(ADMIN, `/v1/change-document-templates/${id}`, { isDefault: true });
    expect(upd.body).toMatchObject({ isDefault: true, version: 2 });
    const apostilas = await t.get(CONTRATOS, '/v1/change-document-templates?kind=apostila');
    expect(apostilas.body.items.filter((x: { isDefault: boolean }) => x.isDefault)).toHaveLength(1);
    expect(
      (await t.patch(ADMIN, `/v1/change-document-templates/${id}`, { active: false })).status,
    ).toBe(422);

    expect((await t.get(SUL_ADMIN, `/v1/change-document-templates/${id}`)).status).toBe(404);
  });
});

describe('minutas', () => {
  it('preenche o modelo do instrumento e pede o PDF; o pedido repetido não duplica', async () => {
    const changeId = await decidedChange();
    const inst = await t.post(CONTRATOS, `/v1/contracts/${merenda}/instruments`, {
      kind: 'termo_aditivo',
      summary: 'Prorroga a vigência e acresce arroz',
      effectsStartOn: day(0),
      changeIds: [changeId],
    });
    expect(inst.status, JSON.stringify(inst.body)).toBe(201);
    const id = inst.body.id as string;

    const preview = await t.post(CONTRATOS, `/v1/instruments/${id}/draft/preview`, {});
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const html = preview.body.html as string;
    expect(preview.body.template.name).toBe('Termo aditivo (padrão)');
    expect(html).toContain('1º Termo Aditivo ao Contrato nº 014/2026');
    expect(html).toContain('<ol><li>');
    expect(html).toContain('vigência até 30/06/2028');
    expect(html).toContain('quantidade 1000,0000 – R$ 6.500,00');
    expect(html).toContain('Impacto financeiro deste termo: R$ 6.500,00');
    expect(html).not.toContain('{{');

    // quem não prepara termos aditivos não gera a minuta
    expect((await t.post(GESTOR, `/v1/instruments/${id}/draft`, {})).status).toBe(403);
    const draft = await t.post(CONTRATOS, `/v1/instruments/${id}/draft`, {});
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect(draft.body).toMatchObject({ kind: 'minuta_documento', status: 'pendente' });
    expect(draft.body.title).toMatch(/Minuta: 1º Termo Aditivo/);
    const again = await t.post(CONTRATOS, `/v1/instruments/${id}/draft`, {});
    expect(again.body.id).toBe(draft.body.id);
    const mine = await t.get(CONTRATOS, '/v1/change-reports?kind=minuta_documento');
    expect(mine.body.items.map((r: { id: string }) => r.id)).toContain(draft.body.id);
    expect((await t.get(CONTRATOS, `/v1/change-reports/${draft.body.id}/file`)).status).toBe(409);

    // modelo de outro tipo é recusado; minuta do pedido (decisão) com o modelo padrão
    const apostila = (await t.get(CONTRATOS, '/v1/change-document-templates?kind=apostila')).body
      .items[0];
    expect(
      (await t.post(CONTRATOS, `/v1/instruments/${id}/draft/preview`, { templateId: apostila.id }))
        .status,
    ).toBe(422);
    const decision = await t.post(PREFEITO, `/v1/contract-changes/${changeId}/draft/preview`, {
      kind: 'decisao',
    });
    expect(decision.status, JSON.stringify(decision.body)).toBe(200);
    expect(decision.body.html).toContain('Aumento do número de alunos atendidos');
    expect(decision.body.html).not.toContain('<urgente>');
    expect(
      (await t.post(CONTRATOS, `/v1/contract-changes/${changeId}/draft/preview`, {})).status,
    ).toBe(422);
    expect((await t.post(SUL_ADMIN, `/v1/instruments/${id}/draft/preview`, {})).status).toBe(404);
  });
});

describe('relatórios das alterações', () => {
  it('pede o PDF, exporta a planilha e isola por órgão', async () => {
    expect(
      (await t.post(CONTRATOS, '/v1/change-reports', { kind: 'alteracoes_contrato' })).status,
    ).toBe(422);
    const r = await t.post(CONTRATOS, '/v1/change-reports', {
      kind: 'alteracoes_contrato',
      contractId: merenda,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ kind: 'alteracoes_contrato', status: 'pendente' });
    expect(r.body.title).toBe('Histórico de alterações do contrato (contrato 014/2026)');
    // relatório das alterações não aparece entre os da fiscalização
    const inspection = await t.get(CONTRATOS, `/v1/reports?contractId=${merenda}`);
    if (inspection.status === 200) {
      expect(inspection.body.items.map((x: { id: string }) => x.id)).not.toContain(r.body.id);
    }

    const xlsx = await t.get(
      CONTRATOS,
      `/v1/change-reports-xlsx?kind=alteracoes_consolidado&periodStart=${day(-30)}`,
    );
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);

    expect((await t.get(SUL_ADMIN, `/v1/change-reports/${r.body.id}`)).status).toBe(404);
    expect((await t.get(GESTOR, `/v1/change-reports/${r.body.id}`)).status).toBe(404);
  });
});
