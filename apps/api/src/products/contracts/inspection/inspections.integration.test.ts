import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from './testing/app';

/** Fase 05, entrega 3a: inspeções, checklist aplicado e calendário. */
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FISCAL_ADM = 'fiscal.adm@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let fiscalMembership = '';
let gestorMembership = '';
let checklistVersion = '';

const inTwoDays = () => new Date(Date.now() + 2 * 86_400_000).toISOString();

const body = (extra: object = {}) => ({
  kind: 'extraordinaria',
  scheduledStart: inTwoDays(),
  location: 'Escola Municipal Rio Branco',
  responsibleMembershipId: fiscalMembership,
  objective: 'Conferir a entrega de gêneros denunciada pela direção',
  checklistVersionId: checklistVersion,
  participants: [
    { membershipId: gestorMembership, role: 'Gestor do contrato' },
    { name: 'Diretora da escola', role: 'Acompanhou a visita' },
  ],
  ...extra,
});

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  fiscalMembership = await t.membershipOf(FISCAL);
  gestorMembership = await t.membershipOf(GESTOR);
  checklistVersion = (
    await t.one<{ id: string }>(
      `select v.id from contracts.checklist_template_versions v
       join contracts.checklist_templates ct on ct.id = v.template_id
       join core.tenants tn on tn.id = ct.tenant_id
       where tn.slug = 'exemplo-norte' and ct.code = 'fornecimento_bens_recebimento'`,
    )
  ).id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

type Item = {
  id: string;
  position: number;
  responseType: string;
  required: boolean;
  response: { conformity: string | null } | null;
};

const answerFor = (type: string) =>
  ({
    conformity: { conformity: 'conforme' },
    yes_no: { booleanValue: true },
    text: { textValue: 'Sem outras observações' },
    number: { numberValue: '120' },
    date: { dateValue: '2026-06-10' },
  })[type]!;

describe('inspeções', () => {
  let id = '';

  it('o fiscal designado agenda a inspeção com checklist e participantes', async () => {
    const res = await t.post(FISCAL, `/v1/contracts/${merenda}/inspections`, body());
    expect(res.status).toBe(201);
    expect(res.body.number).toBeGreaterThan(0);
    id = res.body.id;

    const detail = await t.get(JURIDICO, `/v1/inspections/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      status: 'agendada',
      kind: 'extraordinaria',
      responsible: { membershipId: fiscalMembership },
      checklist: { versionId: checklistVersion, versionNumber: 1 },
      overdue: false,
      myDesignationRoles: [],
    });
    expect(detail.body.participants.map((p: { name: string }) => p.name)).toContain(
      'Diretora da escola',
    );
    const events = (await t.get(CONTRATOS, `/v1/contracts/${merenda}/events?limit=200`)).body
      .items as { type: string; data: { inspectionId?: string } }[];
    expect(
      events.some((e) => e.type === 'inspection_scheduled' && e.data.inspectionId === id),
    ).toBe(true);
  });

  it('quem não é designado não agenda; checklist em rascunho é recusado', async () => {
    expect((await t.post(CONTRATOS, `/v1/contracts/${merenda}/inspections`, body())).status).toBe(
      403,
    );
    expect((await t.post(FISCAL_ADM, `/v1/contracts/${merenda}/inspections`, body())).status).toBe(
      404,
    );
    const draft = await t.post(CONTRATOS, '/v1/checklist-templates', {
      name: 'Rascunho',
      items: [{ question: 'Pergunta?', responseType: 'yes_no' }],
    });
    const res = await t.post(
      FISCAL,
      `/v1/contracts/${merenda}/inspections`,
      body({ checklistVersionId: draft.body.versionId }),
    );
    expect(res.status).toBe(422);
    expect(res.body.errors[0].field).toBe('checklistVersionId');
  });

  it('responde o checklist só em andamento e com o tipo certo de resposta', async () => {
    const detail = await t.get(FISCAL, `/v1/inspections/${id}`);
    const items = detail.body.checklist.items as Item[];
    const conformity = items.find((i) => i.responseType === 'conformity')!;
    const number = items.find((i) => i.responseType === 'number')!;

    expect(
      (
        await t.put(
          FISCAL,
          `/v1/inspections/${id}/responses/${conformity.id}`,
          answerFor('conformity'),
        )
      ).status,
    ).toBe(409);
    expect((await t.post(FISCAL, `/v1/inspections/${id}/start`)).status).toBe(201);

    const wrong = await t.put(FISCAL, `/v1/inspections/${id}/responses/${number.id}`, {
      conformity: 'conforme',
    });
    expect(wrong.status).toBe(422);

    const nc = await t.put(FISCAL, `/v1/inspections/${id}/responses/${conformity.id}`, {
      conformity: 'nao_conforme',
      observation: 'Entrega com 20 kg a menos de arroz',
    });
    expect(nc.status).toBe(200);
    expect(nc.body.suggestOccurrence).toBe(true);

    // corrigir a resposta enquanto em andamento
    const fixed = await t.put(FISCAL, `/v1/inspections/${id}/responses/${conformity.id}`, {
      conformity: 'parcialmente_conforme',
      observation: 'Diferença de 20 kg, reposta no mesmo dia',
    });
    expect(fixed.body.suggestOccurrence).toBe(true);
    const after = await t.get(FISCAL, `/v1/inspections/${id}`);
    const saved = (after.body.checklist.items as Item[]).find((i) => i.id === conformity.id)!;
    expect(saved.response!.conformity).toBe('parcialmente_conforme');

    // checklist não muda depois das primeiras respostas
    const other = await t.one<{ id: string }>(
      `select v.id from contracts.checklist_template_versions v
       join contracts.checklist_templates ct on ct.id = v.template_id
       where ct.tenant_id = (select tenant_id from contracts.contracts where id = $1)
         and ct.code = 'obra_vistoria'`,
      [merenda],
    );
    expect(
      (await t.patch(FISCAL, `/v1/inspections/${id}`, { checklistVersionId: other.id })).status,
    ).toBe(409);
  });

  it('conclui só com as perguntas obrigatórias respondidas, e depois não muda', async () => {
    const missing = await t.post(FISCAL, `/v1/inspections/${id}/complete`, {
      result: 'conforme_com_ressalvas',
    });
    expect(missing.status).toBe(422);
    expect(missing.body.errors.length).toBeGreaterThan(0);

    const items = (await t.get(FISCAL, `/v1/inspections/${id}`)).body.checklist.items as Item[];
    for (const item of items.filter((i) => !i.response)) {
      const res = await t.put(
        FISCAL,
        `/v1/inspections/${id}/responses/${item.id}`,
        answerFor(item.responseType),
      );
      expect(res.status, `pergunta ${item.position}`).toBe(200);
    }
    const done = await t.post(FISCAL, `/v1/inspections/${id}/complete`, {
      result: 'conforme_com_ressalvas',
      observations: 'Diferença reposta no mesmo dia',
    });
    expect(done.status).toBe(201);

    expect((await t.patch(FISCAL, `/v1/inspections/${id}`, { location: 'outro' })).status).toBe(
      409,
    );
    expect(
      (
        await t.put(
          FISCAL,
          `/v1/inspections/${id}/responses/${items[0]!.id}`,
          answerFor('conformity'),
        )
      ).status,
    ).toBe(409);

    const detail = await t.get(FISCAL, `/v1/inspections/${id}`);
    expect(detail.body).toMatchObject({
      status: 'concluida',
      result: 'conforme_com_ressalvas',
      observations: 'Diferença reposta no mesmo dia',
      myDesignationRoles: ['technical_inspector'],
    });
    expect(detail.body.completedAt).not.toBeNull();
    expect(detail.body.history.map((h: { toStatus: string }) => h.toStatus)).toEqual(
      expect.arrayContaining(['agendada', 'em_andamento', 'concluida']),
    );
    const events = (await t.get(CONTRATOS, `/v1/contracts/${merenda}/events?limit=200`)).body
      .items as { type: string }[];
    expect(events.some((e) => e.type === 'inspection_completed')).toBe(true);
  });

  it('reagendar exige motivo; cancelar encerra e grava o histórico', async () => {
    const created = await t.post(
      FISCAL,
      `/v1/contracts/${merenda}/inspections`,
      body({ kind: 'periodica', checklistVersionId: null, participants: [] }),
    );
    const other = created.body.id as string;
    const newDate = new Date(Date.now() + 10 * 86_400_000).toISOString();
    expect(
      (await t.post(FISCAL, `/v1/inspections/${other}/reschedule`, { scheduledStart: newDate }))
        .status,
    ).toBe(422);
    const ok = await t.post(FISCAL, `/v1/inspections/${other}/reschedule`, {
      scheduledStart: newDate,
      reason: 'Escola fechada por reforma na data prevista',
    });
    expect(ok.status).toBe(201);
    const cancel = await t.post(FISCAL, `/v1/inspections/${other}/cancel`, {
      reason: 'Entrega do mês suspensa pela secretaria',
    });
    expect(cancel.status).toBe(201);
    expect(
      (
        await t.post(FISCAL, `/v1/inspections/${other}/reschedule`, {
          scheduledStart: newDate,
          reason: 'Tentativa depois do cancelamento',
        })
      ).status,
    ).toBe(409);
    const detail = await t.get(FISCAL, `/v1/inspections/${other}`);
    const reasons = detail.body.history.map((h: { reason: string | null }) => h.reason);
    expect(reasons).toEqual(
      expect.arrayContaining([
        'Escola fechada por reforma na data prevista',
        'Entrega do mês suspensa pela secretaria',
      ]),
    );
  });

  it('calendário por período, atrasadas e "minhas"', async () => {
    const past = await t.post(
      FISCAL,
      `/v1/contracts/${merenda}/inspections`,
      body({
        kind: 'documental',
        scheduledStart: new Date(Date.now() - 3 * 86_400_000).toISOString(),
        checklistVersionId: null,
        participants: [],
        responsibleMembershipId: gestorMembership,
      }),
    );
    const overdue = await t.get(FISCAL, '/v1/inspections?overdue=true');
    const found = overdue.body.items.find((i: { id: string }) => i.id === past.body.id);
    expect(found).toMatchObject({ overdue: true, status: 'agendada' });

    const today = new Date();
    const from = new Date(today.getTime() - 5 * 86_400_000).toISOString().slice(0, 10);
    const to = new Date(today.getTime() + 5 * 86_400_000).toISOString().slice(0, 10);
    const range = await t.get(
      FISCAL,
      `/v1/inspections?from=${from}&to=${to}&contractId=${merenda}`,
    );
    expect(range.status).toBe(200);
    expect(range.body.items.map((i: { id: string }) => i.id)).toContain(past.body.id);
    for (const i of range.body.items as { scheduledStart: string }[]) {
      expect(i.scheduledStart.slice(0, 10) >= from).toBe(true);
    }

    const mine = await t.get(GESTOR, '/v1/inspections?mine=true');
    expect(mine.body.items.map((i: { id: string }) => i.id)).toContain(past.body.id);
    const fiscalMine = await t.get(FISCAL, '/v1/inspections?mine=true');
    expect(fiscalMine.body.items.map((i: { id: string }) => i.id)).not.toContain(past.body.id);
  });

  it('isolamento: fiscal de outro contrato e outro órgão não veem as inspeções', async () => {
    const list = await t.get(FISCAL_ADM, '/v1/inspections');
    expect(list.status).toBe(200);
    expect(
      list.body.items.every((i: { contract: { id: string } }) => i.contract.id !== merenda),
    ).toBe(true);
    expect((await t.get(FISCAL_ADM, `/v1/inspections/${id}`)).status).toBe(404);

    await t.owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source)
       select tn.id, pm.id, 'addon' from core.tenants tn, core.product_modules pm
       where tn.slug = 'exemplo-sul' and pm.code = 'contracts.inspection'
       on conflict do nothing`,
    );
    expect((await t.get(SUL, `/v1/inspections/${id}`)).status).toBe(404);
    const sul = await t.get(SUL, '/v1/inspections');
    expect(sul.body.items).toHaveLength(0);
  });
});
