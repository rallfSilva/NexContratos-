import 'reflect-metadata';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { devSubject } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigModule } from '../../../config/config.module';
import { JWKS_RESOLVER } from '../../../core/auth/jwt-verifier.service';
import { CoreModule } from '../../../core/core.module';
import { DatabaseModule } from '../../../infra/database/database.module';
import { ContractsModule } from '../contracts.module';

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';

let db: TestDatabase;
let app: INestApplication;
let owner: pg.Pool;
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

async function auth(email: string) {
  const token = await new SignJWT({ email, typ: 'Bearer', azp: 'contratos-web' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(devSubject(email))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  return { Authorization: `Bearer ${token}` };
}
const http = () => request(app.getHttpServer());
const get = async (email: string, url: string) =>
  http()
    .get(url)
    .set(await auth(email));
const post = async (
  email: string,
  url: string,
  body: object = {},
  headers: Record<string, string> = {},
) =>
  http()
    .post(url)
    .set({ ...(await auth(email)), ...headers })
    .send(body);
const patch = async (email: string, url: string, body: object) =>
  http()
    .patch(url)
    .set(await auth(email))
    .send(body);
const put = async (email: string, url: string, body: object) =>
  http()
    .put(url)
    .set(await auth(email))
    .send(body);

/** Fase 05, entrega 2: planos de fiscalização e modelos de checklist. */
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FISCAL_ADM = 'fiscal.adm@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';

let merenda = '';
let fiscalMembership = '';
let gestorMembership = '';

async function one<T>(query: string, params: unknown[] = []): Promise<T> {
  const { rows } = await owner.query(query, params);
  return rows[0] as T;
}
const membershipOf = async (email: string) =>
  (
    await one<{ id: string }>(
      `select m.id from core.memberships m join core.users u on u.id = m.user_id
       join core.tenants t on t.id = m.tenant_id
       where t.slug = 'exemplo-norte' and u.email = $1`,
      [email],
    )
  ).id;

const planBody = (extra: object = {}) => ({
  title: 'Plano de fiscalização da alimentação escolar',
  objectType: 'fornecimento_bens',
  objectives: 'Conferir as entregas mensais de gêneros nas escolas',
  scope: 'Todas as escolas atendidas pelo contrato',
  periodicity: 'mensal',
  startsOn: new Date().toISOString().slice(0, 10),
  verificationCriteria: 'Quantidade, validade e condição das embalagens',
  responsibles: [{ membershipId: fiscalMembership, responsibility: 'Fiscal técnico' }],
  ...extra,
});

beforeAll(async () => {
  db = await startTestDatabase();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: db.appUrl,
    DATABASE_PLATFORM_URL: db.platformUrl,
    REDIS_URL: 'redis://localhost:6379',
    OIDC_ISSUER_URL: ISSUER,
    OIDC_AUDIENCE: AUDIENCE,
    OIDC_JWKS_URL: 'http://keycloak.test/certs',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
  });
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule, DatabaseModule, CoreModule, ContractsModule],
  })
    .overrideProvider(JWKS_RESOLVER)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .compile();
  app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();
  owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  merenda = (
    await one<{ id: string }>(
      `select c.id from contracts.contracts c join core.tenants t on t.id = c.tenant_id
       where t.slug = 'exemplo-norte' and c.number = '014/2026'`,
    )
  ).id;
  fiscalMembership = await membershipOf(FISCAL);
  gestorMembership = await membershipOf(GESTOR);
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await db?.stop();
});

const scheduledOf = async (planId: string) =>
  (
    await owner.query<{ status: string; plan_version_id: string }>(
      `select status, plan_version_id from contracts.inspections where plan_id = $1`,
      [planId],
    )
  ).rows;

describe('planos de fiscalização', () => {
  let planId = '';
  let v1 = '';

  it('o fiscal designado cria o plano; reenvio com a mesma chave não duplica', async () => {
    const key = 'plano-merenda-0001';
    const first = await post(FISCAL, `/v1/contracts/${merenda}/inspection-plans`, planBody(), {
      'Idempotency-Key': key,
    });
    expect(first.status).toBe(201);
    planId = first.body.id;
    v1 = first.body.versionId;

    const again = await post(FISCAL, `/v1/contracts/${merenda}/inspection-plans`, planBody(), {
      'Idempotency-Key': key,
    });
    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    const { rows } = await owner.query(
      'select id from contracts.inspection_plans where contract_id = $1',
      [merenda],
    );
    expect(rows).toHaveLength(1);

    const other = await post(
      FISCAL,
      `/v1/contracts/${merenda}/inspection-plans`,
      planBody({ title: 'Outro título' }),
      { 'Idempotency-Key': key },
    );
    expect(other.status).toBe(409);

    const bad = await post(FISCAL, `/v1/contracts/${merenda}/inspection-plans`, planBody(), {
      'Idempotency-Key': 'x',
    });
    expect(bad.status).toBe(422);
  });

  it('quem não é designado no contrato não registra a fiscalização', async () => {
    // fiscal de outro contrato: nem enxerga este (404)
    expect(
      (await post(FISCAL_ADM, `/v1/contracts/${merenda}/inspection-plans`, planBody())).status,
    ).toBe(404);
    // área de contratos enxerga, mas não elabora planos
    expect(
      (await post(CONTRATOS, `/v1/contracts/${merenda}/inspection-plans`, planBody())).status,
    ).toBe(403);
    // a assessoria jurídica lê o plano
    const read = await get(JURIDICO, `/v1/inspection-plans/${planId}`);
    expect(read.status).toBe(200);
    expect(read.body.versions[0]).toMatchObject({
      versionNumber: 1,
      status: 'rascunho',
      responsibles: [{ membershipId: fiscalMembership, responsibility: 'Fiscal técnico' }],
    });
    // fiscal de outro contrato não vê o plano daqui
    expect((await get(FISCAL_ADM, `/v1/inspection-plans/${planId}`)).status).toBe(404);
    const list = await get(FISCAL_ADM, '/v1/inspection-plans');
    expect(list.body.items.map((p: { id: string }) => p.id)).not.toContain(planId);
  });

  it('valida o conteúdo e exige responsável para enviar à aprovação', async () => {
    const invalid = await post(
      FISCAL,
      `/v1/contracts/${merenda}/inspection-plans`,
      planBody({ periodicity: 'diaria', endsOn: '2000-01-01' }),
    );
    expect(invalid.status).toBe(422);
    const fields = invalid.body.errors.map((e: { field: string }) => e.field);
    expect(fields).toContain('periodicity');

    const noResp = await post(
      GESTOR,
      `/v1/contracts/${merenda}/inspection-plans`,
      planBody({ title: 'Plano sem responsável', responsibles: [] }),
    );
    expect(noResp.status).toBe(201);
    const submit = await post(
      GESTOR,
      `/v1/inspection-plan-versions/${noResp.body.versionId}/submit`,
    );
    expect(submit.status).toBe(422);
  });

  it('o rascunho é editado, enviado e só o gestor designado aprova (outra pessoa)', async () => {
    const edit = await patch(FISCAL, `/v1/inspection-plan-versions/${v1}`, {
      risks: 'Atraso na entrega em escolas rurais',
      responsibles: [
        { membershipId: fiscalMembership, responsibility: 'Fiscal técnico' },
        { membershipId: gestorMembership, responsibility: 'Gestor do contrato' },
      ],
    });
    expect(edit.status).toBe(200);
    expect((await post(FISCAL, `/v1/inspection-plan-versions/${v1}/submit`)).status).toBe(201);
    // aguardando aprovação não se edita
    expect(
      (await patch(FISCAL, `/v1/inspection-plan-versions/${v1}`, { risks: 'outro' })).status,
    ).toBe(409);
    // fiscal não aprova
    expect(
      (await post(FISCAL, `/v1/inspection-plan-versions/${v1}/decision`, { decision: 'aprovar' }))
        .status,
    ).toBe(403);
    const ok = await post(GESTOR, `/v1/inspection-plan-versions/${v1}/decision`, {
      decision: 'aprovar',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe('aprovada');
    expect(ok.body.scheduled).toBeGreaterThan(0);
    expect(ok.body.scheduled).toBeLessThanOrEqual(12);

    const rows = await scheduledOf(planId);
    expect(rows).toHaveLength(ok.body.scheduled);
    expect(rows.every((r) => r.status === 'agendada' && r.plan_version_id === v1)).toBe(true);

    const detail = await get(FISCAL, `/v1/inspection-plans/${planId}`);
    expect(detail.body).toMatchObject({
      status: 'vigente',
      currentVersion: { id: v1, versionNumber: 1, periodicity: 'mensal' },
      openVersion: null,
      scheduledInspections: ok.body.scheduled,
    });

    const events = (await get(CONTRATOS, `/v1/contracts/${merenda}/events?limit=200`)).body
      .items as { type: string }[];
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['inspection_plan_approved', 'inspection_scheduled']),
    );

    // aprovada não muda
    expect(
      (await patch(FISCAL, `/v1/inspection-plan-versions/${v1}`, { risks: 'outro' })).status,
    ).toBe(409);
  });

  it('quem enviou não aprova a própria versão (segregação de funções)', async () => {
    const plan = await post(
      GESTOR,
      `/v1/contracts/${merenda}/inspection-plans`,
      planBody({ title: 'Plano enviado pelo gestor', periodicity: 'sob_demanda' }),
    );
    await post(GESTOR, `/v1/inspection-plan-versions/${plan.body.versionId}/submit`);
    const res = await post(GESTOR, `/v1/inspection-plan-versions/${plan.body.versionId}/decision`, {
      decision: 'aprovar',
    });
    expect(res.status).toBe(403);
    expect(res.body.rule).toBe('request_vs_approve');
  });

  it('nova versão exige motivo, substitui a anterior e refaz o cronograma', async () => {
    expect((await post(FISCAL, `/v1/inspection-plans/${planId}/versions`, planBody())).status).toBe(
      422,
    );
    const v2 = await post(FISCAL, `/v1/inspection-plans/${planId}/versions`, {
      ...planBody({ periodicity: 'bimestral' }),
      changeReason: 'Entregas passaram a ser bimestrais (teste)',
    });
    expect(v2.status).toBe(201);
    expect(v2.body.versionNumber).toBe(2);
    // uma versão aberta por vez
    expect(
      (
        await post(FISCAL, `/v1/inspection-plans/${planId}/versions`, {
          ...planBody(),
          changeReason: 'Segunda versão aberta (teste)',
        })
      ).status,
    ).toBe(409);

    await post(FISCAL, `/v1/inspection-plan-versions/${v2.body.id}/submit`);
    // reprovar exige motivo
    expect(
      (
        await post(GESTOR, `/v1/inspection-plan-versions/${v2.body.id}/decision`, {
          decision: 'reprovar',
        })
      ).status,
    ).toBe(422);
    const ok = await post(GESTOR, `/v1/inspection-plan-versions/${v2.body.id}/decision`, {
      decision: 'aprovar',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.cancelled).toBeGreaterThan(0);

    const rows = await scheduledOf(planId);
    expect(rows.filter((r) => r.status === 'cancelada' && r.plan_version_id === v1)).toHaveLength(
      ok.body.cancelled,
    );
    expect(
      rows.filter((r) => r.status === 'agendada').every((r) => r.plan_version_id === v2.body.id),
    ).toBe(true);

    const detail = await get(FISCAL, `/v1/inspection-plans/${planId}`);
    expect(detail.body.versions.map((v: { status: string }) => v.status)).toEqual([
      'aprovada',
      'substituida',
    ]);
    const history = await get(FISCAL, `/v1/inspection-plans/${planId}/history`);
    const substituted = history.body.items.find(
      (h: { toStatus: string }) => h.toStatus === 'substituida',
    );
    expect(substituted.reason).toBe('Substituída pela versão 2');
  });

  it('o gestor encerra o plano e as inspeções agendadas são canceladas', async () => {
    expect(
      (
        await post(FISCAL, `/v1/inspection-plans/${planId}/close`, {
          reason: 'Contrato encerrado (teste)',
        })
      ).status,
    ).toBe(403);
    const res = await post(GESTOR, `/v1/inspection-plans/${planId}/close`, {
      reason: 'Contrato encerrado (teste)',
    });
    expect(res.status).toBe(201);
    const rows = await scheduledOf(planId);
    expect(rows.some((r) => r.status === 'agendada')).toBe(false);
    expect(
      (
        await post(FISCAL, `/v1/inspection-plans/${planId}/versions`, {
          ...planBody(),
          changeReason: 'Depois de encerrado (teste)',
        })
      ).status,
    ).toBe(409);
  });
});

describe('modelos de checklist', () => {
  let templateId = '';
  let draftId = '';

  const items = [
    {
      section: 'Entrega',
      question: 'Os gêneros chegaram no horário combinado?',
      responseType: 'conformity',
    },
    { question: 'Quantidade de volumes recebidos', responseType: 'number', numberUnit: 'volumes' },
  ];

  it('lista os modelos padrão e filtra por tipo de objeto', async () => {
    const all = await get(FISCAL, '/v1/checklist-templates');
    expect(all.status).toBe(200);
    expect(all.body.items.filter((t: { isSystem: boolean }) => t.isSystem)).toHaveLength(5);
    const obras = await get(FISCAL, '/v1/checklist-templates?objectType=obra');
    expect(obras.body.items.map((t: { code: string }) => t.code)).toEqual(['obra_vistoria']);
    const published = obras.body.items[0].publishedVersion;
    const version = await get(FISCAL, `/v1/checklist-template-versions/${published.id}`);
    expect(version.body.status).toBe('publicada');
    expect(version.body.items.length).toBe(published.items);
  });

  it('a área de contratos cria o modelo; fiscal não', async () => {
    expect(
      (await post(FISCAL, '/v1/checklist-templates', { name: 'Modelo do fiscal', items })).status,
    ).toBe(403);
    const res = await post(CONTRATOS, '/v1/checklist-templates', {
      name: 'Recebimento de merenda',
      objectTypes: ['fornecimento_bens'],
      items,
    });
    expect(res.status).toBe(201);
    templateId = res.body.id;
    draftId = res.body.versionId;
    const invalid = await post(CONTRATOS, '/v1/checklist-templates', {
      name: 'Inválido',
      items: [{ question: 'Unidade em texto?', responseType: 'text', numberUnit: 'kg' }],
    });
    expect(invalid.status).toBe(422);
  });

  it('o rascunho é editado e publicado; publicado não muda', async () => {
    const replaced = await put(CONTRATOS, `/v1/checklist-template-versions/${draftId}/items`, {
      items: [...items, { question: 'Validade dos produtos conferida?', responseType: 'yes_no' }],
    });
    expect(replaced.body.items).toBe(3);
    expect(
      (await post(CONTRATOS, `/v1/checklist-template-versions/${draftId}/publish`)).status,
    ).toBe(201);
    expect(
      (await put(CONTRATOS, `/v1/checklist-template-versions/${draftId}/items`, { items })).status,
    ).toBe(409);
    expect(
      (await post(CONTRATOS, `/v1/checklist-template-versions/${draftId}/publish`)).status,
    ).toBe(409);
  });

  it('nova versão copia as perguntas e não altera a publicada', async () => {
    const v2 = await post(CONTRATOS, `/v1/checklist-templates/${templateId}/versions`, {
      changeNotes: 'Inclui temperatura',
    });
    expect(v2.status).toBe(201);
    expect(v2.body.versionNumber).toBe(2);
    expect(
      (await post(CONTRATOS, `/v1/checklist-templates/${templateId}/versions`, {})).status,
    ).toBe(409);
    const copy = await get(FISCAL, `/v1/checklist-template-versions/${v2.body.id}`);
    expect(copy.body.items).toHaveLength(3);
    await put(CONTRATOS, `/v1/checklist-template-versions/${v2.body.id}/items`, {
      items: [{ question: 'Temperatura dos refrigerados (°C)', responseType: 'number' }],
    });
    const original = await get(FISCAL, `/v1/checklist-template-versions/${draftId}`);
    expect(original.body.items).toHaveLength(3);
    const detail = await get(FISCAL, `/v1/checklist-templates/${templateId}`);
    expect(detail.body.publishedVersion).toMatchObject({ id: draftId, versionNumber: 1 });
    expect(detail.body.draftVersion).toMatchObject({ id: v2.body.id, versionNumber: 2 });
  });

  it('duplica o modelo padrão, que continua intacto, e inativa a cópia', async () => {
    const list = await get(CONTRATOS, '/v1/checklist-templates?objectType=obra');
    const source = list.body.items[0];
    const dup = await post(CONTRATOS, `/v1/checklist-templates/${source.id}/duplicate`, {
      name: 'Vistoria de obra (secretaria de obras)',
    });
    expect(dup.status).toBe(201);
    const copy = await get(CONTRATOS, `/v1/checklist-templates/${dup.body.id}`);
    expect(copy.body).toMatchObject({
      duplicatedFromId: source.id,
      isSystem: false,
      objectTypes: source.objectTypes,
      draftVersion: { versionNumber: 1 },
    });
    const draft = await get(CONTRATOS, `/v1/checklist-template-versions/${dup.body.versionId}`);
    expect(draft.body.items).toHaveLength(source.publishedVersion.items);

    const off = await patch(CONTRATOS, `/v1/checklist-templates/${dup.body.id}`, { active: false });
    expect(off.status).toBe(200);
    const active = await get(CONTRATOS, '/v1/checklist-templates?active=true');
    expect(active.body.items.map((t: { id: string }) => t.id)).not.toContain(dup.body.id);

    // publicar sem perguntas
    const empty = await post(CONTRATOS, '/v1/checklist-templates', { name: 'Vazio' });
    expect(
      (await post(CONTRATOS, `/v1/checklist-template-versions/${empty.body.versionId}/publish`))
        .status,
    ).toBe(422);
  });
});

describe('isolamento entre órgãos', () => {
  it('sem o módulo de fiscalização no plano, o órgão não acessa as rotas', async () => {
    expect((await get(SUL, '/v1/checklist-templates')).status).toBe(403);
  });

  it('com o módulo ativo, o outro órgão não vê planos nem modelos daqui', async () => {
    await owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source)
       select t.id, pm.id, 'addon' from core.tenants t, core.product_modules pm
       where t.slug = 'exemplo-sul' and pm.code = 'contracts.inspection'
       on conflict do nothing`,
    );
    const norteTemplate = await one<{ id: string }>(
      `select ct.id from contracts.checklist_templates ct join core.tenants t on t.id = ct.tenant_id
       where t.slug = 'exemplo-norte' limit 1`,
    );
    const nortePlan = await one<{ id: string }>(
      `select p.id from contracts.inspection_plans p limit 1`,
    );
    const nortePlanVersion = await one<{ id: string }>(
      `select id from contracts.inspection_plan_versions where plan_id = $1 limit 1`,
      [nortePlan.id],
    );
    expect((await get(SUL, `/v1/checklist-templates/${norteTemplate.id}`)).status).toBe(404);
    expect((await get(SUL, `/v1/inspection-plans/${nortePlan.id}`)).status).toBe(404);
    expect(
      (await post(SUL, `/v1/inspection-plan-versions/${nortePlanVersion.id}/submit`)).status,
    ).toBe(403);
    const templates = await get(SUL, '/v1/checklist-templates');
    expect(templates.status).toBe(200);
    expect(templates.body.items.map((t: { id: string }) => t.id)).not.toContain(norteTemplate.id);
    const plans = await get(SUL, '/v1/inspection-plans');
    expect(plans.body.items).toHaveLength(0);
    // o gestor do outro órgão não cria plano num contrato daqui
    expect(
      (
        await post(
          'gestor@sul.exemplo.invalid',
          `/v1/contracts/${merenda}/inspection-plans`,
          planBody(),
        )
      ).status,
    ).toBe(404);
  });
});
