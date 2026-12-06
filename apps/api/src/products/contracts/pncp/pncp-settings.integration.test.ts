import type { PncpConnection, PncpMappings } from '@nexmind/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 11, entregas 1 e 2: configuração do conector PNCP e liberação de produção. */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const PLATAFORMA = 'plataforma@nexmind.invalid';

let t: InspectionTestApp;
let orgId: string;

beforeAll(async () => {
  t = await startInspectionTestApp();
  orgId = (
    await t.one<{ id: string }>(
      `select o.id from core.organizations o join core.tenants t on t.id = o.tenant_id
       where t.slug = 'exemplo-norte' order by o.cnpj limit 1`,
    )
  ).id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('conector PNCP do cliente', () => {
  it('começa não configurado, em treinamento, sem expor credencial', async () => {
    const res = await t.get(ADMIN, '/v1/pncp/connection');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const c = res.body as PncpConnection;
    expect(c).toMatchObject({
      configured: false,
      environment: 'treinamento',
      status: 'nao_configurado',
    });
    expect(c.portalUrl).toContain('treina.pncp.gov.br');
    expect(JSON.stringify(c)).not.toMatch(/senha|password/i);
  });

  it('o órgão não passa para produção sem a liberação da NexMind', async () => {
    expect((await t.put(ADMIN, '/v1/pncp/connection', { active: true })).status).toBe(200);
    const prod = await t.put(ADMIN, '/v1/pncp/connection', { environment: 'producao' });
    expect(prod.status).toBe(409);
    expect(prod.body.detail).toMatch(/liberada/);
  });

  it('só quem configura altera; o fiscal nem lê', async () => {
    expect((await t.put(CONTRATOS, '/v1/pncp/connection', { active: true })).status).toBe(403);
    expect((await t.get(FISCAL, '/v1/pncp/connection')).status).toBe(403);
  });

  it('autorização por entidade: uma ativa, revogação com motivo', async () => {
    const body = {
      organizationId: orgId,
      basis: 'termo_autorizacao',
      basisDescription: 'Termo de autorização assinado em 01/12/2026',
      responsibleName: 'Pessoa Responsável',
      authorizedOn: '2026-12-01',
    };
    const first = await t.post(ADMIN, '/v1/pncp/authorizations', body);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.cnpj).toMatch(/^[0-9A-Z]{14}$/);
    expect((await t.post(ADMIN, '/v1/pncp/authorizations', body)).status).toBe(409);
    const short = await t.post(ADMIN, `/v1/pncp/authorizations/${first.body.id}/revoke`, {
      reason: 'curto',
    });
    expect(short.status).toBe(422);
    const revoked = await t.post(ADMIN, `/v1/pncp/authorizations/${first.body.id}/revoke`, {
      reason: 'Termo substituído por novo instrumento',
    });
    expect(revoked.status).toBe(201);
    expect(revoked.body.revokedAt).not.toBeNull();
    expect((await t.post(ADMIN, '/v1/pncp/authorizations', body)).status).toBe(201);
    const list = await t.get(ADMIN, '/v1/pncp/authorizations?includeRevoked=true');
    expect(list.body.items).toHaveLength(2);
  });

  it('pedir teste de conexão grava o pedido e o evento para o worker', async () => {
    const res = await t.post(ADMIN, '/v1/pncp/health-checks', {});
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ environment: 'treinamento', status: 'pendente' });
    const again = await t.post(ADMIN, '/v1/pncp/health-checks', {});
    expect(again.status).toBe(409);
    const event = await t.one<{ n: number }>(
      `select count(*)::int as n from core.outbox_events
       where event_type = 'contracts.pncp.health_check_requested' and payload->>'checkId' = $1`,
      [res.body.id],
    );
    expect(event.n).toBe(1);
    const prod = await t.post(ADMIN, '/v1/pncp/health-checks', { environment: 'producao' });
    expect(prod.status).toBe(409);
  });

  it('domínios do manual vêm prontos e as correspondências bloqueiam código inexistente', async () => {
    const domains = await t.get(ADMIN, '/v1/pncp/domains');
    expect(domains.status).toBe(200);
    expect(
      domains.body.items.filter((d: { domain: string }) => d.domain === 'categoria_processo'),
    ).toHaveLength(11);

    const before = (await t.get(ADMIN, '/v1/pncp/mappings')).body as PncpMappings;
    expect(before.missing).toBe(before.items.length);
    const category = before.items.find((i) => i.domain === 'categoria_processo')!;
    const ok = await t.put(ADMIN, '/v1/pncp/mappings', {
      domain: 'categoria_processo',
      localValue: category.localValue,
      pncpCode: '8',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const after = ok.body as PncpMappings;
    expect(after.missing).toBe(before.missing - 1);
    expect(after.items.find((i) => i.localValue === category.localValue)?.pncpName).toBe(
      'Serviços',
    );
    // Tipo de contrato vem só da API do PNCP: sem atualizar os domínios, não há código válido.
    const bad = await t.put(ADMIN, '/v1/pncp/mappings', {
      domain: 'tipo_contrato',
      localValue: 'contrato',
      pncpCode: '1',
    });
    expect(bad.status).toBe(422);
    const unknown = await t.put(ADMIN, '/v1/pncp/mappings', {
      domain: 'tipo_contrato',
      localValue: 'inventado',
      pncpCode: '1',
    });
    expect(unknown.status).toBe(422);
    const removed = await t.put(ADMIN, '/v1/pncp/mappings', {
      domain: 'categoria_processo',
      localValue: category.localValue,
      pncpCode: null,
    });
    expect((removed.body as PncpMappings).missing).toBe(before.missing);
  });
});

describe('liberação de produção pelo Painel NexMind', () => {
  it('exige teste completo em treinamento e registra quem liberou', async () => {
    const tenantId = (
      await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
    ).id;
    const evidence = { evidence: 'Contrato de teste incluído e excluído em treinamento em 05/12.' };
    const early = await t.post(
      PLATAFORMA,
      `/v1/platform/integrations/pncp/${tenantId}/production`,
      evidence,
    );
    expect(early.status).toBe(409);

    await t.owner.query(
      `update core.integration_health_checks set status = 'concluido', result = 'ok', finished_at = now()
       where tenant_id = $1`,
      [tenantId],
    );
    const list = await t.get(PLATAFORMA, '/v1/platform/integrations/pncp');
    expect(list.status).toBe(200);
    expect(list.body.items[0].treinamentoConfirmedAt).not.toBeNull();
    const ok = await t.post(
      PLATAFORMA,
      `/v1/platform/integrations/pncp/${tenantId}/production`,
      evidence,
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const row = await t.one<{ production_enabled_by: string }>(
      `select production_enabled_by from core.integration_connections where tenant_id = $1`,
      [tenantId],
    );
    expect(row.production_enabled_by).toBe(PLATAFORMA);

    const prod = await t.put(ADMIN, '/v1/pncp/connection', { environment: 'producao' });
    expect(prod.status, JSON.stringify(prod.body)).toBe(200);
    expect((prod.body as PncpConnection).portalUrl).toBe('https://pncp.gov.br/app');

    // O cliente não consegue mexer na liberação nem pelo banco (gatilho), e a NexMind revoga.
    const revoke = await t.post(
      PLATAFORMA,
      `/v1/platform/integrations/pncp/${tenantId}/production/revoke`,
      { reason: 'Revogado para novo ciclo de testes' },
    );
    expect(revoke.status).toBe(201);
    const back = await t.get(ADMIN, '/v1/pncp/connection');
    expect(back.body).toMatchObject({ environment: 'treinamento', productionEnabled: false });
  });
});
