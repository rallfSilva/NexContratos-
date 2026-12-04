import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Central de alterações (fase 07, entrega 2): pedido com alterações, tramitação pelo fluxo da
 * trilha sem pular etapa obrigatória, manifestações, decisão com segregação e isolamento.
 */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const CONTROLE = 'controle@norte.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let itemId = '';
let typeId: Record<string, string> = {};

const text = (s: string) => `${s} conforme os autos do processo.`;

async function act(email: string, id: string, body: object) {
  return t.post(email, `/v1/contract-changes/${id}/actions`, body);
}

async function newRequest(email = GESTOR, type = 'aditivo_prazo_valor', extra: object = {}) {
  const res = await t.post(email, `/v1/contracts/${merenda}/changes`, {
    changeTypeId: typeId[type],
    origin: 'acordo',
    description: 'Prorrogação e acréscimo de refeições para o contraturno escolar',
    justification: 'Ampliação do atendimento do programa de alimentação escolar',
    requestedOn: '2026-11-20',
    lines: [
      { nature: 'prazo', termEndsAfter: '2027-12-31', description: 'Prorrogação por 12 meses' },
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: itemId,
        quantityDelta: '100',
        description: 'Refeições do contraturno',
      },
    ],
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  const contract = await t.get(CONTRATOS, `/v1/contracts/${merenda}`);
  itemId = contract.body.items[0].id;
  const types = await t.get(CONTRATOS, '/v1/contract-change-types');
  typeId = Object.fromEntries(
    (types.body.items as { code: string; id: string }[]).map((x) => [x.code, x.id]),
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('central de alterações', () => {
  it('lista os tipos e os fluxos padrão do órgão', async () => {
    expect(Object.keys(typeId)).toHaveLength(14);
    const flows = await t.get(CONTROLE, '/v1/change-workflows');
    expect(flows.status).toBe(200);
    const aditivo = flows.body.items.find(
      (f: { track: string; isDefault: boolean }) => f.track === 'aditivo' && f.isDefault,
    );
    expect(aditivo.steps.map((s: { stepCode: string }) => s.stepCode).slice(0, 4)).toEqual([
      'registro',
      'analise_documental',
      'analise_gestor',
      'manifestacao_tecnica',
    ]);
  });

  it('tramita pelo fluxo sem pular etapa obrigatória e decide com valores aprovados', async () => {
    const id = await newRequest();
    let detail = await t.get(GESTOR, `/v1/contract-changes/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      status: 'solicitada',
      track: 'aditivo',
      plannedInstrument: 'termo_aditivo',
      currentStep: 'registro',
      canEdit: true,
    });
    expect(detail.body.lines).toHaveLength(2);
    expect(detail.body.lines[1].estimatedAmount).not.toBeNull();
    expect(detail.body.allowedActions).toEqual(expect.arrayContaining(['manifestar', 'cancelar']));
    expect(detail.body.allowedActions).not.toContain('decidir');

    // o gestor não conduz a instrução; o setor de contratos sim
    expect((await act(GESTOR, id, { action: 'instruir', text: text('Instrução') })).status).toBe(
      403,
    );
    // pular a análise documental (obrigatória) é recusado
    const skip = await act(CONTRATOS, id, {
      action: 'encaminhar',
      stepCode: 'analise_gestor',
      text: text('Encaminho ao gestor'),
    });
    expect(skip.status).toBe(409);
    expect(skip.body.missingSteps).toEqual(['analise_documental']);

    const doc = await act(CONTRATOS, id, {
      action: 'encaminhar',
      stepCode: 'analise_documental',
      text: text('Encaminho para conferência dos documentos'),
    });
    expect(doc.status, JSON.stringify(doc.body)).toBe(201);
    expect(
      (
        await act(CONTRATOS, id, {
          action: 'manifestar',
          opinionKind: 'documental',
          text: text('Documentação completa'),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await act(CONTRATOS, id, {
          action: 'encaminhar',
          stepCode: 'analise_gestor',
          text: text('Encaminho ao gestor do contrato'),
        })
      ).status,
    ).toBe(201);
    // o fiscal designado se manifesta pela designação; o gestor também
    expect(
      (
        await act(FISCAL, id, {
          action: 'manifestar',
          opinionKind: 'tecnica',
          text: text('A demanda do contraturno está comprovada'),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await act(GESTOR, id, {
          action: 'manifestar',
          opinionKind: 'gestor',
          text: text('De acordo com a ampliação'),
        })
      ).status,
    ).toBe(201);
    // manifestação técnica não é obrigatória no aditivo: pode seguir para o financeiro
    expect(
      (
        await act(CONTRATOS, id, {
          action: 'encaminhar',
          stepCode: 'analise_financeira',
          text: text('Encaminho para disponibilidade orçamentária'),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await act(FINANCEIRO, id, {
          action: 'manifestar',
          opinionKind: 'financeira',
          text: text('Há dotação para o exercício seguinte'),
        })
      ).status,
    ).toBe(201);
    // devolução para o gestor e retomada
    const back = await act(CONTRATOS, id, {
      action: 'devolver',
      stepCode: 'analise_gestor',
      text: text('Devolvo para ajustar a quantidade pedida'),
    });
    expect(back.status).toBe(201);
    const edit = await t.patch(GESTOR, `/v1/contract-changes/${id}`, {
      lines: [
        { nature: 'prazo', termEndsAfter: '2027-12-31' },
        {
          nature: 'quantitativa',
          direction: 'acrescimo',
          contractItemId: itemId,
          quantityDelta: '80',
        },
      ],
    });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    const send = await act(CONTRATOS, id, {
      action: 'enviar_decisao',
      text: text('Instrução concluída, à autoridade competente'),
    });
    expect(send.status, JSON.stringify(send.body)).toBe(201);

    // quem não tem a permissão de decidir não decide
    expect(
      (await act(CONTRATOS, id, { action: 'decidir', decision: 'deferido', text: text('Defiro') }))
        .status,
    ).toBe(403);
    detail = await t.get(PREFEITO, `/v1/contract-changes/${id}`);
    expect(detail.body.allowedActions).toContain('decidir');
    const [prazo, item] = detail.body.lines as { id: string }[];
    // deferimento parcial sem dizer o que foi aprovado é recusado
    expect(
      (
        await act(PREFEITO, id, {
          action: 'decidir',
          decision: 'deferido_parcialmente',
          text: text('Defiro em parte'),
        })
      ).status,
    ).toBe(422);
    const decided = await act(PREFEITO, id, {
      action: 'decidir',
      decision: 'deferido_parcialmente',
      text: text('Defiro a prorrogação e 50 refeições'),
      lines: [
        { id: prazo!.id, approvedTermEnds: '2027-12-31' },
        { id: item!.id, approvedQuantityDelta: '50' },
      ],
    });
    expect(decided.status, JSON.stringify(decided.body)).toBe(201);

    detail = await t.get(CONTRATOS, `/v1/contract-changes/${id}`);
    expect(detail.body).toMatchObject({
      status: 'deferida_parcialmente',
      decision: 'deferido_parcialmente',
      currentStep: 'formalizacao',
      canEdit: false,
    });
    expect(detail.body.lines[1]).toMatchObject({
      quantityDelta: '80.0000',
      approvedQuantityDelta: '50.0000',
    });
    expect(
      detail.body.workflow.find((w: { stepCode: string }) => w.stepCode === 'analise_juridica'),
    ).toMatchObject({ required: false, done: false });
    expect((detail.body.steps as { action: string }[]).map((s) => s.action)).toEqual(
      expect.arrayContaining([
        'situacao',
        'encaminhamento',
        'manifestacao',
        'devolucao',
        'decisao',
      ]),
    );
    // decidido, o pedido não muda mais
    expect(
      (
        await t.patch(CONTRATOS, `/v1/contract-changes/${id}`, {
          description: 'Outra descrição qualquer',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await act(JURIDICO, id, {
          action: 'manifestar',
          opinionKind: 'juridica',
          text: text('Tarde'),
        })
      ).status,
    ).toBe(409);

    const events = await t.get(CONTRATOS, `/v1/contracts/${merenda}/events`);
    const types = (events.body.items ?? events.body).map((e: { type: string }) => e.type);
    expect(types).toEqual(expect.arrayContaining(['change_requested', 'change_decided']));
  });

  it('central: grupos, indicadores e paginação', async () => {
    await newRequest(CONTRATOS, 'apostilamento', {
      lines: [],
      description: 'Apostila para registrar nova dotação orçamentária',
    });
    const list = await t.get(CONTROLE, '/v1/contract-changes?pageSize=1');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.total).toBeGreaterThanOrEqual(2);
    const page2 = await t.get(CONTROLE, '/v1/contract-changes?pageSize=1&page=2');
    expect(page2.body.items[0].id).not.toBe(list.body.items[0].id);

    const awaiting = await t.get(
      CONTRATOS,
      `/v1/contract-changes?group=aguardando_formalizacao&contractId=${merenda}`,
    );
    expect(awaiting.body.items.length).toBeGreaterThanOrEqual(1);
    expect(
      awaiting.body.items.every((i: { status: string }) =>
        ['deferida', 'deferida_parcialmente', 'em_formalizacao'].includes(i.status),
      ),
    ).toBe(true);
    const byTrack = await t.get(CONTRATOS, '/v1/contract-changes?track=apostilamento&q=dotação');
    expect(byTrack.body.items).toHaveLength(1);

    const overview = await t.get(CONTRATOS, '/v1/contract-changes/overview');
    expect(overview.status).toBe(200);
    expect(overview.body.open).toBeGreaterThanOrEqual(1);
    expect(overview.body.awaitingFormalization).toBeGreaterThanOrEqual(1);
    expect(overview.body.financialImpact).toMatchObject({ net: '0.00' });
    expect(overview.body.byTrack.map((b: { track: string }) => b.track)).toEqual(
      expect.arrayContaining(['aditivo', 'apostilamento']),
    );
  });

  it('recusa pedido em contrato encerrado e item de outro contrato', async () => {
    const closed = await t.contractOf('031/2025');
    const onClosed = await t.post(CONTRATOS, `/v1/contracts/${closed}/changes`, {
      changeTypeId: typeId.aditivo_prazo,
      description: 'Prorrogação de contrato já encerrado',
      justification: 'Teste de situação do contrato',
      requestedOn: '2026-11-20',
      lines: [{ nature: 'prazo', termEndsAfter: '2027-12-31' }],
    });
    expect(onClosed.status).toBe(409);
    const limpeza = await t.contractOf('001/2026');
    const other = await t.get(CONTRATOS, `/v1/contracts/${limpeza}`);
    const wrongItem = await t.post(CONTRATOS, `/v1/contracts/${merenda}/changes`, {
      changeTypeId: typeId.acrescimo,
      description: 'Acréscimo com item de outro contrato',
      justification: 'Teste de item de outro contrato',
      requestedOn: '2026-11-20',
      lines: [
        {
          nature: 'quantitativa',
          direction: 'acrescimo',
          contractItemId: other.body.items[0].id,
          quantityDelta: '1',
        },
      ],
    });
    expect(wrongItem.status).toBe(422);
    const badSign = await t.post(CONTRATOS, `/v1/contracts/${merenda}/changes`, {
      changeTypeId: typeId.supressao,
      description: 'Supressão com sinal trocado',
      justification: 'Teste do sinal da quantidade',
      requestedOn: '2026-11-20',
      lines: [
        {
          nature: 'quantitativa',
          direction: 'supressao',
          contractItemId: itemId,
          quantityDelta: '5',
        },
      ],
    });
    expect(badSign.status).toBe(422);
  });

  it('quem pediu cancela o próprio pedido; o controle interno não altera', async () => {
    const id = await newRequest();
    expect((await act(CONTROLE, id, { action: 'cancelar', text: text('Cancelo') })).status).toBe(
      403,
    );
    const cancel = await act(GESTOR, id, {
      action: 'cancelar',
      text: text('Pedido em duplicidade'),
    });
    expect(cancel.status).toBe(201);
    const detail = await t.get(GESTOR, `/v1/contract-changes/${id}`);
    expect(detail.body).toMatchObject({ status: 'cancelada', statusReason: expect.any(String) });
    expect(detail.body.allowedActions).toEqual([]);
  });

  it('quem registrou o pedido não o decide (segregação)', async () => {
    await t.owner.query(
      `insert into core.user_roles (tenant_id, membership_id, role_id)
       select m.tenant_id, m.id, r.id from core.memberships m
       join core.users u on u.id = m.user_id
       join core.tenants tn on tn.id = m.tenant_id
       join core.roles r on r.tenant_id = m.tenant_id and r.code = 'competent_authority'
       where tn.slug = 'exemplo-norte' and u.email = $1
       on conflict do nothing`,
      [GESTOR],
    );
    const id = await newRequest(GESTOR, 'aditivo_prazo', {
      lines: [{ nature: 'prazo', termEndsAfter: '2027-06-30' }],
    });
    for (const [stepCode, kind] of [
      ['analise_documental', 'documental'],
      ['analise_gestor', 'gestor'],
      ['analise_financeira', 'financeira'],
    ] as const) {
      await act(CONTRATOS, id, { action: 'encaminhar', stepCode, text: text('Encaminho') });
      await act(CONTRATOS, id, {
        action: 'manifestar',
        opinionKind: kind,
        text: text('De acordo'),
      });
    }
    expect(
      (await act(CONTRATOS, id, { action: 'enviar_decisao', text: text('À decisão') })).status,
    ).toBe(201);
    const denied = await act(GESTOR, id, {
      action: 'decidir',
      decision: 'deferido',
      text: text('Defiro o meu próprio pedido'),
    });
    expect(denied.status).toBe(403);
    expect(denied.body.type).toBe('urn:nexmind:problem:segregation-of-duties');
    const ok = await act(PREFEITO, id, {
      action: 'decidir',
      decision: 'indeferido',
      text: text('Indefiro'),
    });
    expect(ok.status).toBe(201);
    const closed = await act(CONTRATOS, id, { action: 'encerrar', text: text('Arquive-se') });
    expect(closed.status).toBe(201);
  });

  it('outro órgão não vê nem age sobre os pedidos', async () => {
    const id = await newRequest();
    expect((await t.get(SUL_ADMIN, `/v1/contract-changes/${id}`)).status).toBe(404);
    const list = await t.get(SUL_ADMIN, '/v1/contract-changes');
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { id: string }) => i.id)).not.toContain(id);
    expect((await act(SUL_ADMIN, id, { action: 'cancelar', text: text('Cancelo') })).status).toBe(
      404,
    );
    expect(
      (
        await t.post(SUL_ADMIN, `/v1/contracts/${merenda}/changes`, {
          changeTypeId: typeId.aditivo_prazo,
          description: 'Pedido em contrato de outro órgão',
          justification: 'Tentativa do teste de isolamento',
          requestedOn: '2026-11-20',
        })
      ).status,
    ).toBeOneOf([403, 404]);
  });
});
