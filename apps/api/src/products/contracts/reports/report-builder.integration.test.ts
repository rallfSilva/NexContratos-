import type {
  BuilderDatasetInfo,
  BuilderPreview,
  ReportSchedule,
  ReportTemplate,
} from '@nexmind/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 10, entrega 8: construtor (só chaves de conjuntos definidos no código, alcance de quem
 * lê), modelos salvos (próprios e compartilhados, arquivamento) e agendamentos (permissão,
 * destinatários válidos, próxima execução, desativação).
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const CONSULTA = 'consulta@norte.exemplo.invalid';

let t: InspectionTestApp;

const headers = async (email: string) => ({
  ...(await t.auth(email)),
  'X-Tenant': 'exemplo-norte',
});
const http = () => request(t.app.getHttpServer());
const get = async (email: string, url: string) =>
  http()
    .get(url)
    .set(await headers(email));
const send = async (email: string, method: 'post' | 'patch', url: string, body: object = {}) => {
  const req = method === 'post' ? http().post(url) : http().patch(url);
  return req.set(await headers(email)).send(body);
};
const ok = (res: { status: number; body: unknown }, status = 200) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);

const CONTRACTS_DEF = {
  dataset: 'contratos',
  fields: ['contrato', 'fornecedor'],
  filters: [],
  sort: [{ field: 'contrato', dir: 'asc' }],
};

beforeAll(async () => {
  t = await startInspectionTestApp();
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('construtor de relatórios', () => {
  it('lista conjuntos com os campos liberados para quem lê', async () => {
    const res = await get(ADMIN, '/v1/report-builder/datasets');
    ok(res);
    const sets = res.body as BuilderDatasetInfo[];
    expect(sets.map((s) => s.code)).toContain('contratos');
    const contratos = sets.find((s) => s.code === 'contratos')!;
    expect(contratos.available).toBe(true);
    expect(contratos.fields.find((f) => f.key === 'contrato')?.operators).toContain('contains');
  });

  it('prévia respeita o alcance: o fiscal vê só o contrato em que atua', async () => {
    const admin = await send(ADMIN, 'post', '/v1/report-builder/preview', CONTRACTS_DEF);
    const gestor = await send(GESTOR, 'post', '/v1/report-builder/preview', CONTRACTS_DEF);
    ok(admin);
    ok(gestor);
    const a = admin.body as BuilderPreview;
    const g = gestor.body as BuilderPreview;
    expect(a.columns.map((c) => c.label)).toEqual(['Contrato', 'Fornecedor']);
    expect(a.rows.length).toBeGreaterThan(g.rows.length);
    expect(g.rows.map((r) => r[0])).toContain('014/2026');
  });

  it('recusa campo, operador e valor fora do definido no código', async () => {
    const bad = await send(ADMIN, 'post', '/v1/report-builder/preview', {
      ...CONTRACTS_DEF,
      fields: ['contrato', 'senha'],
    });
    expect(bad.status).toBe(422);
    const op = await send(ADMIN, 'post', '/v1/report-builder/preview', {
      ...CONTRACTS_DEF,
      filters: [{ field: 'fornecedor', op: 'gte', value: 'x' }],
    });
    expect(op.status).toBe(422);
    const injection = await send(ADMIN, 'post', '/v1/report-builder/preview', {
      ...CONTRACTS_DEF,
      filters: [{ field: 'contrato', op: 'contains', value: "'; drop table x; --" }],
    });
    ok(injection);
    expect((injection.body as BuilderPreview).rows).toEqual([]);
    // Sem permissão de montar (perfil de consulta).
    const viewer = await send(CONSULTA, 'post', '/v1/report-builder/preview', CONTRACTS_DEF);
    expect(viewer.status).toBe(403);
  });

  it('exporta XLSX e CSV com cabeçalho', async () => {
    const res = await http()
      .post('/v1/report-builder/export')
      .set(await headers(ADMIN))
      .send({ definition: CONTRACTS_DEF, format: 'csv', title: 'Contratos e fornecedores' });
    ok(res);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Contratos e fornecedores');
    expect(res.text).toContain('014/2026');
  });
});

describe('modelos e agendamentos', () => {
  let template: ReportTemplate;

  it('salva modelo, compartilha só a definição e arquiva', async () => {
    const res = await send(ADMIN, 'post', '/v1/report-templates', {
      kind: 'construtor',
      name: 'Contratos por fornecedor',
      shared: true,
      definition: CONTRACTS_DEF,
    });
    ok(res, 201);
    template = res.body as ReportTemplate;
    expect(template).toMatchObject({ mine: true, shared: true, archived: false });

    // Compartilhado: o gestor vê o modelo e, ao rodar, vê só o seu alcance.
    const list = await get(GESTOR, '/v1/report-templates');
    ok(list);
    expect((list.body as ReportTemplate[]).map((x) => x.id)).toContain(template.id);
    const run = await send(GESTOR, 'post', `/v1/report-templates/${template.id}/run`);
    ok(run);
    expect((run.body as BuilderPreview).rows.map((r) => r[0])).toContain('014/2026');
    // Só o dono altera.
    const edit = await send(GESTOR, 'patch', `/v1/report-templates/${template.id}`, {
      kind: 'construtor',
      name: 'Outro nome',
      shared: false,
      definition: CONTRACTS_DEF,
    });
    expect(edit.status).toBe(403);

    const central = await send(ADMIN, 'post', '/v1/report-templates', {
      kind: 'central',
      name: 'Relação geral',
      definition: { kind: 'contratos_relacao' },
    });
    ok(central, 201);
  });

  it('agenda com destinatários do órgão, calcula a próxima execução e desativa', async () => {
    const members = await t.membershipOf(FISCAL);
    const body = {
      templateId: template.id,
      name: 'Contratos toda segunda',
      frequency: 'semanal',
      weekday: 1,
      hour: 8,
      format: 'xlsx',
      recipientMembershipIds: [members],
      emailLink: true,
    };
    // Sem a permissão de agendar.
    const denied = await send(GESTOR, 'post', '/v1/report-schedules', body);
    expect(denied.status).toBe(403);
    const missingDay = await send(ADMIN, 'post', '/v1/report-schedules', {
      ...body,
      weekday: null,
    });
    expect(missingDay.status).toBe(422);
    const stranger = await send(ADMIN, 'post', '/v1/report-schedules', {
      ...body,
      recipientMembershipIds: ['00000000-0000-7000-8000-000000000000'],
    });
    expect(stranger.status).toBe(422);

    const res = await send(ADMIN, 'post', '/v1/report-schedules', body);
    ok(res, 201);
    const s = res.body as ReportSchedule;
    expect(s.active).toBe(true);
    expect(s.recipients).toHaveLength(1);
    const next = new Date(s.nextRunAt!);
    expect(next.getTime()).toBeGreaterThan(Date.now());
    expect(next.getUTCDay()).toBe(1);

    const off = await send(ADMIN, 'post', `/v1/report-schedules/${s.id}/deactivate`);
    ok(off, 201);
    expect(off.body).toMatchObject({ active: false, nextRunAt: null });

    const runs = await get(ADMIN, `/v1/report-schedules/${s.id}/runs`);
    ok(runs);
    expect(runs.body).toEqual([]);
    const mine = await get(FISCAL, '/v1/report-deliveries');
    ok(mine);
    expect(mine.body).toEqual([]);

    // Arquivar o modelo desativa os agendamentos e o tira da lista.
    await send(ADMIN, 'post', `/v1/report-schedules/${s.id}/activate`);
    const arch = await send(ADMIN, 'post', `/v1/report-templates/${template.id}/archive`);
    ok(arch, 201);
    const after = await get(ADMIN, '/v1/report-schedules');
    expect((after.body as ReportSchedule[]).find((x) => x.id === s.id)?.active).toBe(false);
    const list = await get(ADMIN, '/v1/report-templates');
    expect((list.body as ReportTemplate[]).map((x) => x.id)).not.toContain(template.id);
  });
});
