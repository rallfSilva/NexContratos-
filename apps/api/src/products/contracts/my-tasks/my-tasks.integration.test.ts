import type { MyTask, MyTaskList } from '@nexmind/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 10, entrega 6: Minhas tarefas. Pendências de todos os módulos de quem está logado, cada
 * uma lida com a permissão e o alcance do próprio módulo; grupos; e "assumir" com trava.
 */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const CONSULTA = 'consulta@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let tenantId = '';
let invoiceId = '';
let actionId = '';
let inspectionId = '';

const headers = async (email: string) => ({
  ...(await t.auth(email)),
  'X-Tenant': email.includes('@sul.') ? 'exemplo-sul' : 'exemplo-norte',
});
const get = async (email: string, url: string) =>
  request(t.app.getHttpServer())
    .get(url)
    .set(await headers(email));
const mine = async (email: string, query = '') => {
  const res = await get(email, `/v1/my-tasks${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as MyTaskList;
};
const post = async (email: string, url: string, body: object = {}) =>
  t.post(email, url, body, await headers(email));
const find = (list: MyTaskList, source: string, id: string) =>
  list.items.find((x: MyTask) => x.source === source && x.id === id);

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  const c = await t.one<{ tenant_id: string; supplier_id: string }>(
    'select tenant_id, supplier_id from contracts.contracts where id = $1',
    [merenda],
  );
  tenantId = c.tenant_id;
  invoiceId = (
    await t.one<{ id: string }>(
      `insert into contracts.invoices (tenant_id, contract_id, supplier_id, kind, number,
         issued_on, received_on, gross_amount, status)
       values ($1, $2, $3, 'nfe', '9901', current_date - 3, current_date - 2, 1500, 'aguardando_atesto')
       returning id`,
      [tenantId, merenda, c.supplier_id],
    )
  ).id;
  const fiscal = await t.membershipOf(FISCAL);
  inspectionId = (
    await t.one<{ id: string }>(
      `insert into contracts.inspections (tenant_id, contract_id, kind, scheduled_start,
         responsible_membership_id, objective)
       values ($1, $2, 'presencial', now() + interval '10 days', $3, 'Vistoria da cozinha central')
       returning id`,
      [tenantId, merenda, fiscal],
    )
  ).id;
  actionId = (
    await t.one<{ id: string }>(
      `insert into contracts.corrective_actions (tenant_id, contract_id, inspection_id, description,
         required_action, responsible_membership_id, due_on, priority)
       values ($1, $2, $4, 'Cardápio fora do padrão', 'Reapresentar o cardápio semanal', $3,
         current_date - 5, 'alta') returning id`,
      [tenantId, merenda, fiscal, inspectionId],
    )
  ).id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('minhas tarefas', () => {
  it('junta pendências da fiscalização e das notas, com grupos e link para o módulo', async () => {
    const list = await mine(FISCAL);
    expect(list.sources).toEqual(
      expect.arrayContaining(['nota_fiscal', 'providencia', 'inspecao']),
    );

    const action = find(list, 'providencia', actionId)!;
    expect(action).toMatchObject({
      assignment: 'pessoa',
      claimable: false,
      overdue: true,
      group: 'vencidas',
      priority: 'alta',
      href: `/fiscalizacao/providencias/${actionId}`,
      contract: { id: merenda, number: '014/2026' },
    });
    const inspection = find(list, 'inspecao', inspectionId)!;
    expect(inspection).toMatchObject({ group: 'pendentes', stage: 'Agendada' });

    const invoice = find(list, 'nota_fiscal', invoiceId)!;
    expect(invoice).toMatchObject({
      assignment: 'designacao',
      stage: 'Atesto',
      claimable: true,
      group: 'pendentes',
      href: `/financeiro/notas/${invoiceId}`,
    });
    expect(list.counts.vencidas).toBeGreaterThanOrEqual(1);

    const onlyLate = await mine(FISCAL, '?group=vencidas');
    expect(onlyLate.items.every((x) => x.group === 'vencidas')).toBe(true);
    const search = await mine(FISCAL, '?q=cozinha');
    expect(search.items.map((x) => x.id)).toEqual([inspectionId]);
  });

  it('assumir trava a pendência de designação contra outra pessoa', async () => {
    expect(find(await mine(GESTOR), 'nota_fiscal', invoiceId)).toBeTruthy();

    const claim = await post(FISCAL, `/v1/my-tasks/nota_fiscal/${invoiceId}/claim`);
    expect(claim.status, JSON.stringify(claim.body)).toBe(200);
    expect(claim.body.claimedBy.name).toBeTruthy();
    expect(find(await mine(FISCAL), 'nota_fiscal', invoiceId)).toMatchObject({
      group: 'em_andamento',
      claimable: false,
    });

    // o gestor também está designado, mas a pendência já foi assumida
    expect((await post(GESTOR, `/v1/my-tasks/nota_fiscal/${invoiceId}/claim`)).status).toBe(409);
    expect(find(await mine(GESTOR), 'nota_fiscal', invoiceId)).toBeUndefined();
    expect((await post(GESTOR, `/v1/my-tasks/nota_fiscal/${invoiceId}/release`)).status).toBe(403);
    // assumir de novo é idempotente
    expect((await post(FISCAL, `/v1/my-tasks/nota_fiscal/${invoiceId}/claim`)).status).toBe(200);

    // pendência de pessoa não se assume; e quem não é designado não acha a pendência
    expect((await post(FISCAL, `/v1/my-tasks/providencia/${actionId}/claim`)).status).toBe(409);
    expect((await post(CONSULTA, `/v1/my-tasks/nota_fiscal/${invoiceId}/claim`)).status).toBe(404);
    expect((await post(FISCAL, `/v1/my-tasks/fluxo/${invoiceId}/claim`)).status).toBe(409);

    expect((await post(FISCAL, `/v1/my-tasks/nota_fiscal/${invoiceId}/release`)).status).toBe(204);
    expect(find(await mine(GESTOR), 'nota_fiscal', invoiceId)).toMatchObject({ claimable: true });
  });

  it('a trava vale só para a etapa em que foi feita', async () => {
    expect((await post(GESTOR, `/v1/my-tasks/nota_fiscal/${invoiceId}/claim`)).status).toBe(200);
    await t.owner.query(
      `update contracts.invoices set status = 'aguardando_correcao', status_reason = 'Valor divergente'
       where id = $1`,
      [invoiceId],
    );
    // devolvida ao fornecedor: sai da caixa da designação e vai ao setor financeiro, sem trava
    expect(find(await mine(GESTOR), 'nota_fiscal', invoiceId)).toBeUndefined();
    expect(find(await mine(FINANCEIRO), 'nota_fiscal', invoiceId)).toMatchObject({
      group: 'aguardando_terceiros',
      assignment: 'perfil',
      stage: 'Correção pelo fornecedor',
      claimedBy: null,
    });
  });

  it('inclui etapas de alteração e tarefas do fluxo genérico', async () => {
    const types = await get(CONTRATOS, '/v1/contract-change-types');
    const typeId = Object.fromEntries(
      (types.body.items as { code: string; id: string }[]).map((x) => [x.code, x.id]),
    );
    const change = await post(GESTOR, `/v1/contracts/${merenda}/changes`, {
      changeTypeId: typeId.aditivo_prazo,
      description: 'Prorrogação do fornecimento da merenda escolar',
      justification: 'Continuidade do atendimento do programa de alimentação escolar',
      requestedOn: '2026-11-20',
      lines: [{ nature: 'prazo', termEndsAfter: '2027-12-31' }],
    });
    expect(change.status, JSON.stringify(change.body)).toBe(201);
    const changeId = change.body.id as string;

    const office = find(await mine(CONTRATOS), 'alteracao', changeId)!;
    expect(office).toMatchObject({
      assignment: 'perfil',
      href: `/contratos/alteracoes/${changeId}`,
    });
    expect(find(await mine(FISCAL), 'alteracao', changeId)).toBeUndefined();

    const fwd = await post(CONTRATOS, `/v1/contract-changes/${changeId}/actions`, {
      action: 'encaminhar',
      stepCode: 'analise_documental',
      text: 'Encaminho para conferência dos documentos do pedido.',
    });
    expect(fwd.status, JSON.stringify(fwd.body)).toBe(201);
    const step = find(await mine(CONTRATOS), 'alteracao', changeId);
    expect(step?.stage).toBe('Análise documental');

    // fluxo genérico: processo avulso começa na análise do setor de contratos
    const defs = await get(CONTRATOS, '/v1/workflow-definitions');
    const def = (defs.body.items as { code: string; id: string }[]).find(
      (d) => d.code === 'processo_avulso',
    )!;
    const started = await post(CONTRATOS, '/v1/workflow-instances', {
      definitionId: def.id,
      title: 'Pedido de cessão de sala',
      processNumber: 'PA 77/2026',
    });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    const task = (await mine(CONTRATOS, '?source=fluxo')).items.find((x) =>
      x.title.includes('Pedido de cessão de sala'),
    )!;
    expect(task).toMatchObject({ source: 'fluxo', assignment: 'perfil', claimable: true });
    expect(task.href).toBe(`/fluxos/processos/${started.body.id}`);
  });

  it('não mostra pendências sem permissão nem de outro órgão', async () => {
    const viewer = await mine(CONSULTA);
    expect(viewer.items.filter((x) => x.group !== 'concluidas')).toEqual([]);
    const sul = await mine(SUL);
    expect(sul.items.some((x) => x.id === invoiceId || x.id === actionId)).toBe(false);
  });
});
