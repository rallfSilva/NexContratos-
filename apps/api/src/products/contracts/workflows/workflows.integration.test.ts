import type { WorkflowTask } from '@nexmind/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 10, entrega 5: fluxo genérico. Modelos padrão, análise de documento (com a situação da
 * análise no índice), processo avulso com autorização, segregação de funções, construtor com
 * validação e pré-visualização, versões, devolução, complementação, encaminhamento, suspensão,
 * prorrogação e cancelamento.
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const CONSULTA = 'consulta@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let documentId = '';

/** Quem tem vínculo nos dois órgãos de exemplo escolhe o órgão pelo cabeçalho. */
const headers = async (email: string) => ({
  ...(await t.auth(email)),
  'X-Tenant': email.includes('@sul.') ? 'exemplo-sul' : 'exemplo-norte',
});
const http = () => request(t.app.getHttpServer());
const api = {
  del: async (email: string, url: string) =>
    http()
      .delete(url)
      .set(await headers(email)),
  get: async (email: string, url: string) =>
    http()
      .get(url)
      .set(await headers(email)),
  post: async (email: string, url: string, body: object = {}) =>
    http()
      .post(url)
      .set(await headers(email))
      .send(body),
  put: async (email: string, url: string, body: object) =>
    http()
      .put(url)
      .set(await headers(email))
      .send(body),
  patch: async (email: string, url: string, body: object) =>
    http()
      .patch(url)
      .set(await headers(email))
      .send(body),
  upload: async (
    email: string,
    url: string,
    data: object,
    file?: { buf: Buffer; name: string },
  ) => {
    const r = http()
      .post(url)
      .set(await headers(email))
      .field('dados', JSON.stringify(data));
    return file ? r.attach('arquivo', file.buf, file.name) : r;
  },
};

const ok = (res: { status: number; body: unknown }, status = 201) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);

const roleId = async (code: string) =>
  (
    await t.one<{ id: string }>(
      `select r.id from core.roles r join core.tenants t on t.id = r.tenant_id
       where t.slug = 'exemplo-norte' and r.code = $1`,
      [code],
    )
  ).id;
const definition = async (code: string) =>
  (await api.get(ADMIN, '/v1/workflow-definitions')).body.items.find(
    (d: { code: string }) => d.code === code,
  ) as { id: string; publishedVersion: number };
const openTask = (detail: { body: { tasks: WorkflowTask[] } }) =>
  detail.body.tasks.find((x) =>
    ['pendente', 'em_andamento', 'aguardando_complementacao'].includes(x.status),
  )!;
const review = async (id: string) =>
  (await api.get(CONTRATOS, `/v1/documents/${id}`)).body.reviewStatus as string;

beforeAll(async () => {
  t = await startInspectionTestApp();
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('modelos', () => {
  it('lista os modelos padrão publicados e os fluxos especializados', async () => {
    const list = await api.get(CONSULTA, '/v1/workflow-definitions');
    ok(list, 200);
    const codes = list.body.items.map((d: { code: string }) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['analise_documento', 'processo_avulso']));
    expect((await definition('analise_documento')).publishedVersion).toBe(1);
    const spec = await api.get(CONSULTA, '/v1/workflow-specialized');
    expect(spec.body.items.map((s: { code: string }) => s.code)).toEqual([
      'alteracoes',
      'pedidos_ata',
    ]);
    expect((await api.post(CONSULTA, '/v1/workflow-definitions', {})).status).toBe(403);
  });
});

describe('análise de documento', () => {
  let instanceId = '';

  it('inicia, assume, pede complementação, recebe e aprova, com a situação no índice', async () => {
    const doc = await api.upload(
      CONTRATOS,
      '/v1/general-documents',
      { kind: 'parecer_tecnico', title: 'Parecer técnico da reforma' },
      { buf: PDF, name: 'parecer.pdf' },
    );
    ok(doc);
    documentId = doc.body.documentId;
    const def = await definition('analise_documento');

    const started = await api.post(JURIDICO, '/v1/workflow-instances', {
      definitionId: def.id,
      title: 'Conferir o parecer técnico',
      documentId,
    });
    ok(started);
    instanceId = started.body.id;
    expect(started.body).toMatchObject({ status: 'em_andamento', subject: 'documento' });
    expect(started.body.number).toMatch(/^WF-\d{4}-000001$/);
    expect(started.body.currentStage.name).toBe('Conferência documental');
    expect(await review(documentId)).toBe('pendente');
    const dup = await api.post(JURIDICO, '/v1/workflow-instances', {
      definitionId: def.id,
      title: 'De novo',
      documentId,
    });
    expect(dup.status).toBe(409);

    const task = openTask(started);
    expect(task.status).toBe('pendente');
    // consulta não está designada
    expect(
      (await api.post(CONSULTA, `/v1/workflow-tasks/${task.id}/decide`, { outcome: 'aprovar' }))
        .status,
    ).toBe(403);
    const claimed = await api.post(CONTRATOS, `/v1/workflow-tasks/${task.id}/claim`);
    ok(claimed);
    expect(openTask(claimed).status).toBe('em_andamento');
    expect(await review(documentId)).toBe('em_analise');
    // trava contra dois usuários: o administrador também passa a ser do setor de contratos
    expect((await api.post(ADMIN, `/v1/workflow-tasks/${task.id}/claim`)).status).toBe(403);
    await t.owner.query(
      `insert into core.user_roles (tenant_id, membership_id, role_id)
       select m.tenant_id, m.id, $2 from core.memberships m where m.id = $1`,
      [await t.membershipOf(ADMIN), await roleId('contracts_office')],
    );
    expect((await api.post(ADMIN, `/v1/workflow-tasks/${task.id}/claim`)).status).toBe(409);

    expect(
      (
        await api.post(CONTRATOS, `/v1/workflow-tasks/${task.id}/decide`, {
          outcome: 'complementar',
        })
      ).status,
    ).toBe(422);
    const stale = await api.post(CONTRATOS, `/v1/workflow-tasks/${task.id}/decide`, {
      outcome: 'aprovar',
      version: 1,
    });
    expect(stale.status).toBe(409);
    const asked = await api.post(CONTRATOS, `/v1/workflow-tasks/${task.id}/decide`, {
      outcome: 'complementar',
      justification: 'Falta a assinatura do responsável técnico',
    });
    ok(asked);
    expect(asked.body.status).toBe('aguardando_complementacao');
    expect(await review(documentId)).toBe('complementacao');
    expect(
      (await api.post(CONTRATOS, `/v1/workflow-tasks/${task.id}/decide`, { outcome: 'aprovar' }))
        .status,
    ).toBe(409);
    expect(
      (
        await api.post(CONSULTA, `/v1/workflow-instances/${instanceId}/complement`, {
          note: 'Segue',
        })
      ).status,
    ).toBe(403);
    const answered = await api.post(JURIDICO, `/v1/workflow-instances/${instanceId}/complement`, {
      note: 'Parecer assinado juntado',
    });
    ok(answered);
    expect(answered.body.status).toBe('em_andamento');

    const approved = await api.post(CONTRATOS, `/v1/workflow-tasks/${task.id}/decide`, {
      outcome: 'aprovar',
      version: openTask(answered).version,
    });
    ok(approved);
    expect(approved.body).toMatchObject({ status: 'aprovada', currentStage: null });
    expect(await review(documentId)).toBe('aprovado');
    const types = approved.body.events.map((e: { type: string }) => e.type);
    expect(types).toEqual([
      'criacao',
      'inicio',
      'encaminhamento',
      'recebimento',
      'complementacao_pedida',
      'complementacao',
      'aprovacao',
      'encerramento',
    ]);
    // histórico só de inserção
    await expect(
      t.owner.query(
        `update contracts.workflow_events set justification = 'x' where instance_id = $1`,
        [instanceId],
      ),
    ).rejects.toThrow(/somente de inserção/);
  });

  it('mostra só a quem pode ver e isola os órgãos', async () => {
    const list = await api.get(JURIDICO, `/v1/workflow-instances?documentId=${documentId}`);
    ok(list, 200);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([instanceId]);
    await t.owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source)
       select t.id, m.id, 'addon' from core.tenants t, core.product_modules m
       where t.slug = 'exemplo-sul' and m.code = 'contracts.workflows'
       on conflict do nothing`,
    );
    expect((await api.get(SUL, `/v1/workflow-instances/${instanceId}`)).status).toBe(404);
  });
});

describe('processo avulso', () => {
  it('análise e autorização, com segregação de funções e devolução', async () => {
    const def = await definition('processo_avulso');
    const started = await api.post(PREFEITO, '/v1/workflow-instances', {
      definitionId: def.id,
      title: 'Cessão de uso de sala',
      processNumber: '2026.0099',
      amount: 1000,
    });
    ok(started);
    const id = started.body.id;
    const analise = openTask(started);
    ok(
      await api.post(CONTRATOS, `/v1/workflow-tasks/${analise.id}/decide`, { outcome: 'aprovar' }),
    );
    const detail = await api.get(PREFEITO, `/v1/workflow-instances/${id}`);
    const autorizacao = openTask(detail);
    expect(detail.body.currentStage.name).toBe('Autorização');
    // o setor de contratos não é a autoridade
    expect(
      (
        await api.post(CONTRATOS, `/v1/workflow-tasks/${autorizacao.id}/decide`, {
          outcome: 'aprovar',
        })
      ).status,
    ).toBe(403);
    // quem iniciou não autoriza
    const self = await api.post(PREFEITO, `/v1/workflow-tasks/${autorizacao.id}/decide`, {
      outcome: 'aprovar',
    });
    expect(self.status).toBe(403);
    expect(self.body.type).toMatch(/segregation|segregacao/);
    // devolver volta à análise
    const back = await api.post(PREFEITO, `/v1/workflow-tasks/${autorizacao.id}/decide`, {
      outcome: 'devolver',
      justification: 'Falta a manifestação da unidade',
    });
    ok(back);
    expect(back.body.currentStage.name).toBe('Análise administrativa');
    // na primeira etapa não há para onde devolver
    expect(
      (
        await api.post(CONTRATOS, `/v1/workflow-tasks/${openTask(back).id}/decide`, {
          outcome: 'devolver',
          justification: 'Sem etapa anterior',
        })
      ).status,
    ).toBe(409);
  });

  it('encaminha, suspende, retoma, prorroga e cancela com justificativa', async () => {
    const def = await definition('processo_avulso');
    const started = await api.post(CONTRATOS, '/v1/workflow-instances', {
      definitionId: def.id,
      title: 'Pedido de informação',
    });
    ok(started);
    const id = started.body.id;
    const task = openTask(started);
    const juridico = await t.membershipOf(JURIDICO);
    const fwd = await api.post(CONTRATOS, `/v1/workflow-tasks/${task.id}/forward`, {
      assigneeType: 'pessoa',
      assigneeId: juridico,
      justification: 'Matéria jurídica',
    });
    ok(fwd);
    expect(openTask(fwd).assignee).toMatchObject({ type: 'pessoa', id: juridico });
    const due = openTask(fwd).dueOn;
    expect((await api.post(CONTRATOS, `/v1/workflow-instances/${id}/suspend`, {})).status).toBe(
      422,
    );
    ok(
      await api.post(CONTRATOS, `/v1/workflow-instances/${id}/suspend`, {
        reason: 'Aguardando a unidade',
      }),
    );
    expect(
      (await api.post(JURIDICO, `/v1/workflow-tasks/${task.id}/decide`, { outcome: 'aprovar' }))
        .status,
    ).toBe(409);
    const resumed = await api.post(CONTRATOS, `/v1/workflow-instances/${id}/resume`, {
      reason: 'Informação recebida',
    });
    ok(resumed);
    expect(openTask(resumed).dueOn).toBe(due);
    const extended = await api.post(CONTRATOS, `/v1/workflow-tasks/${task.id}/extend`, {
      days: 5,
      reason: 'Volume de processos',
    });
    ok(extended);
    expect(openTask(extended).dueOn! > due!).toBe(true);
    expect(
      (await api.post(JURIDICO, `/v1/workflow-instances/${id}/cancel`, { reason: 'Desistência' }))
        .status,
    ).toBe(403);
    const cancelled = await api.post(CONTRATOS, `/v1/workflow-instances/${id}/cancel`, {
      reason: 'Pedido retirado',
    });
    ok(cancelled);
    expect(cancelled.body.status).toBe('cancelada');
    expect(cancelled.body.tasks.every((x: { status: string }) => x.status !== 'pendente')).toBe(
      true,
    );
  });
});

describe('construtor', () => {
  it('valida, pré-visualiza com condição, publica e versiona sem afetar processos em curso', async () => {
    const created = await api.post(CONTRATOS, '/v1/workflow-definitions', {
      code: 'parecer_valor',
      name: 'Processo com parecer por valor',
      subject: 'processo',
    });
    ok(created);
    const draft = created.body.versions[0];
    expect(draft.status).toBe('rascunho');
    const office = await roleId('contracts_office');
    const legal = await roleId('legal');
    const authority = await roleId('competent_authority');
    const stage = (code: string, role: string, extra: object = {}) => ({
      code,
      name: code,
      stageType: 'analise_administrativa',
      assigneeType: 'perfil',
      assigneeId: role,
      ...extra,
    });

    const cyclic = await api.put(CONTRATOS, `/v1/workflow-definition-versions/${draft.id}/stages`, {
      stages: [
        stage('etapa_a', office, { nextOnApprove: 'etapa_b' }),
        stage('etapa_b', office, { nextOnApprove: 'etapa_a' }),
      ],
    });
    expect(cyclic.status, JSON.stringify(cyclic.body)).toBe(422);
    expect(JSON.stringify(cyclic.body.problems)).toMatch(/ciclo/);
    const missing = await api.put(
      CONTRATOS,
      `/v1/workflow-definition-versions/${draft.id}/stages`,
      {
        stages: [stage('etapa_a', '00000000-0000-7000-8000-000000000000')],
      },
    );
    expect(missing.status).toBe(422);

    const saved = await api.put(CONTRATOS, `/v1/workflow-definition-versions/${draft.id}/stages`, {
      stages: [
        stage('analise', office),
        stage('juridica', legal, {
          stageType: 'analise_juridica',
          conditionType: 'valor_acima',
          conditionValue: '50000',
        }),
        stage('autorizacao', authority, { stageType: 'autorizacao' }),
      ],
    });
    ok(saved, 200);
    const small = await api.post(
      CONTRATOS,
      `/v1/workflow-definition-versions/${draft.id}/preview`,
      {
        amount: 1000,
      },
    );
    expect(small.body.steps).toEqual([
      { code: 'analise', name: 'analise', skipped: false },
      { code: 'juridica', name: 'juridica', skipped: true },
      { code: 'autorizacao', name: 'autorizacao', skipped: false },
    ]);
    // sem versão publicada, não inicia
    expect(
      (
        await api.post(CONTRATOS, '/v1/workflow-instances', {
          definitionId: created.body.id,
          title: 'Teste',
        })
      ).status,
    ).toBe(409);
    ok(await api.post(CONTRATOS, `/v1/workflow-definition-versions/${draft.id}/publish`));
    // versão publicada não muda
    expect(
      (
        await api.put(CONTRATOS, `/v1/workflow-definition-versions/${draft.id}/stages`, {
          stages: [stage('etapa_x', office)],
        })
      ).status,
    ).toBe(409);

    const big = await api.post(CONTRATOS, '/v1/workflow-instances', {
      definitionId: created.body.id,
      title: 'Contratação de valor alto',
      amount: 80000,
    });
    ok(big);
    expect(big.body.stages.map((s: { skipped: boolean }) => s.skipped)).toEqual([
      false,
      false,
      false,
    ]);
    const smallRun = await api.post(CONTRATOS, '/v1/workflow-instances', {
      definitionId: created.body.id,
      title: 'Contratação de valor baixo',
      amount: 100,
    });
    ok(smallRun);
    ok(
      await api.post(CONTRATOS, `/v1/workflow-tasks/${openTask(smallRun).id}/decide`, {
        outcome: 'aprovar',
      }),
    );
    const after = await api.get(CONTRATOS, `/v1/workflow-instances/${smallRun.body.id}`);
    expect(after.body.currentStage.name).toBe('autorizacao');
    expect(after.body.events.map((e: { type: string }) => e.type)).toContain('etapa_dispensada');

    // versão 2 só com uma etapa; o processo em curso segue a versão 1
    const v2 = await api.post(CONTRATOS, `/v1/workflow-definitions/${created.body.id}/drafts`);
    ok(v2);
    const draft2 = v2.body.versions.find((v: { status: string }) => v.status === 'rascunho');
    expect(draft2.stages).toHaveLength(3);
    ok(
      await api.put(CONTRATOS, `/v1/workflow-definition-versions/${draft2.id}/stages`, {
        stages: [stage('analise', office)],
      }),
      200,
    );
    const published = await api.post(
      CONTRATOS,
      `/v1/workflow-definition-versions/${draft2.id}/publish`,
    );
    ok(published);
    expect(published.body.publishedVersion).toBe(2);
    expect(published.body.versions.map((v: { status: string }) => v.status)).toEqual([
      'publicada',
      'retirada',
    ]);
    const still = await api.get(CONTRATOS, `/v1/workflow-instances/${big.body.id}`);
    expect(still.body.definition.version).toBe(1);
    expect(still.body.stages).toHaveLength(3);
  });
});
