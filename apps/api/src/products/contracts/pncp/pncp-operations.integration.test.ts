import type { PncpOperation } from '@nexmind/contracts';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 11, entrega 4: preparação, pendências, autorização e segregação. */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';

let t: InspectionTestApp;
let tenantId: string;
let contract: {
  id: string;
  organization_id: string;
  category_id: string;
  managing_unit_id: string | null;
};

const prepare = (email: string, body: object) => t.post(email, '/v1/pncp/operations', body);

beforeAll(async () => {
  t = await startInspectionTestApp();
  tenantId = (
    await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
  ).id;
  contract = await t.one(
    `select c.id, c.organization_id, c.category_id, c.managing_unit_id
     from contracts.contracts c join contracts.suppliers s on s.id = c.supplier_id
     where c.tenant_id = $1 and c.status = 'active' and c.deleted_at is null
       and s.person_type = 'pj'
     order by c.number limit 1`,
    [tenantId],
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

/** Deixa o contrato e o cliente prontos para publicar (o que as pendências pedem). */
async function fixPendencies() {
  const o = t.owner;
  await o.query(
    `insert into core.integration_connections (tenant_id, connector, status) values ($1, 'pncp', 'em_homologacao')
     on conflict (tenant_id, connector) do update set active = true`,
    [tenantId],
  );
  await o.query(
    `insert into contracts.pncp_authorizations (tenant_id, organization_id, basis, basis_description,
       responsible_name, authorized_on, verified_treinamento_at)
     values ($1, $2, 'termo_autorizacao', 'Termo assinado', 'Pessoa Responsável', '2026-12-01', now())
     on conflict do nothing`,
    [tenantId, contract.organization_id],
  );
  await o.query(`update core.organizations set pncp_unit_code = '1001' where id = $1`, [
    contract.organization_id,
  ]);
  for (const env of ['treinamento', 'producao']) {
    await o.query(
      `insert into contracts.pncp_domain_values (environment, domain, code, name, source)
       values ($1, 'tipo_contrato', '1', 'Contrato (termo inicial)', 'api'),
              ($1, 'tipo_documento', '12', 'Contrato', 'api')
       on conflict do nothing`,
      [env],
    );
  }
  await o.query(
    `insert into contracts.pncp_domain_mappings (tenant_id, domain, local_value, pncp_code) values
       ($1, 'tipo_contrato', 'contrato', '1'),
       ($1, 'tipo_documento', 'contrato_assinado', '12'),
       ($1, 'categoria_processo', $2, '8')
     on conflict do nothing`,
    [tenantId, contract.category_id],
  );
  await o.query(
    `update contracts.contracts set pncp_purchase_cnpj = (select cnpj from core.organizations where id = organization_id),
       pncp_purchase_year = 2026, pncp_purchase_sequence = 45, instrument_type = 'contrato',
       process_number = coalesce(process_number, '23/2026'), signed_on = coalesce(signed_on, starts_on)
     where id = $1`,
    [contract.id],
  );
  const file = await t.one<{ id: string }>(
    `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type, size_bytes,
       sha256, status)
     values ($1, 'nexmind-files', $2, 'contrato.pdf', 'application/pdf', 1000, $3, 'stored')
     returning id`,
    [tenantId, `${tenantId}/2026-12/contrato-pncp.pdf`, 'a'.repeat(64)],
  );
  await o.query(
    `insert into contracts.contract_documents (tenant_id, contract_id, kind, title, file_id, stage)
     values ($1, $2, 'contrato_assinado', 'Contrato assinado', $3, 'assinado')`,
    [tenantId, contract.id, file.id],
  );
}

describe('preparação e pendências', () => {
  let opId: string;

  it('sem configuração: a operação fica com pendências que bloqueiam', async () => {
    const res = await prepare(CONTRATOS, {
      recordType: 'contrato',
      kind: 'incluir',
      contractId: contract.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const op = res.body as PncpOperation;
    opId = op.id;
    expect(op.status).toBe('pendencias');
    const fields = op.issues.filter((i) => i.blocking).map((i) => i.field);
    expect(fields).toEqual(
      expect.arrayContaining([
        'organization',
        'connection',
        'pncpPurchase',
        'instrumentType',
        'document',
      ]),
    );
    expect(op.payloadHash).toBeNull();
    // Uma operação aberta por registro.
    const dup = await prepare(CONTRATOS, {
      recordType: 'contrato',
      kind: 'incluir',
      contractId: contract.id,
    });
    expect(dup.status).toBe(409);
  });

  it('o fiscal não prepara; retificar sem publicação é bloqueado', async () => {
    expect(
      (await prepare(FISCAL, { recordType: 'contrato', kind: 'incluir', contractId: contract.id }))
        .status,
    ).toBe(403);
    const noJust = await prepare(CONTRATOS, {
      recordType: 'contrato',
      kind: 'retificar',
      contractId: contract.id,
    });
    expect(noJust.status).toBe(422);
  });

  it('corrigidas as pendências, revalidar deixa pronta para autorizar', async () => {
    await fixPendencies();
    const res = await t.post(CONTRATOS, `/v1/pncp/operations/${opId}/revalidate`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const op = res.body as PncpOperation;
    expect(op.issues.filter((i) => i.blocking)).toEqual([]);
    expect(op.status).toBe('aguardando_autorizacao');
    expect(op.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(op.payload).toMatchObject({
      method: 'POST',
      path: expect.stringMatching(/^\/v1\/orgaos\/[0-9A-Z]{14}\/contratos$/),
      body: {
        tipoContratoId: 1,
        categoriaProcessoId: 8,
        sequencialCompra: 45,
        codigoUnidade: '1001',
      },
      file: { mode: 'after', field: 'arquivo', typeCode: '12' },
      reconcile: { by: 'contratos_da_contratacao' },
    });
  });

  it('autorização vale só para o conteúdo conferido; mudou o contrato, cai', async () => {
    const before = (await t.get(CONTRATOS, `/v1/pncp/operations/${opId}`)).body as PncpOperation;
    await t.owner.query(
      `update contracts.contracts set object = object || ' (ajustado)' where id = $1`,
      [contract.id],
    );
    const stale = await t.post(CONTRATOS, `/v1/pncp/operations/${opId}/authorize`, {
      payloadHash: before.payloadHash,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.detail).toMatch(/mudou/);
    const fresh = (await t.get(CONTRATOS, `/v1/pncp/operations/${opId}`)).body as PncpOperation;
    expect(fresh.payloadHash).not.toBe(before.payloadHash);
    const wrong = await t.post(CONTRATOS, `/v1/pncp/operations/${opId}/authorize`, {
      payloadHash: before.payloadHash,
    });
    expect(wrong.status).toBe(409);
    const ok = await t.post(CONTRATOS, `/v1/pncp/operations/${opId}/authorize`, {
      payloadHash: fresh.payloadHash,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((ok.body as PncpOperation).status).toBe('autorizada');
    const event = await t.one<{ n: number }>(
      `select count(*)::int as n from core.outbox_events
       where event_type = 'contracts.pncp.operation_authorized' and payload->>'operationId' = $1`,
      [opId],
    );
    expect(event.n).toBe(1);
  });

  it('termo e documento esperam o contrato estar publicado', async () => {
    const doc = await t.one<{ id: string }>(
      `select id from contracts.contract_documents where contract_id = $1 and kind = 'contrato_assinado'`,
      [contract.id],
    );
    const res = await prepare(CONTRATOS, {
      recordType: 'documento_contrato',
      kind: 'incluir',
      contractId: contract.id,
      contractDocumentId: doc.id,
    });
    expect(res.status).toBe(201);
    const op = res.body as PncpOperation;
    expect(op.issues.map((i) => i.message)).toContain('o contrato ainda não foi publicado no PNCP');
    const list = await t.get(CONTRATOS, `/v1/pncp/contracts/${contract.id}`);
    expect(list.status).toBe(200);
    expect(list.body.operations).toHaveLength(2);
    expect(list.body.publishable.documents.map((d: { id: string }) => d.id)).toContain(doc.id);
    expect(list.body.publishable.invoices).toEqual([]);
    const cancel = await t.post(CONTRATOS, `/v1/pncp/operations/${op.id}/cancel`, {
      reason: 'Aguardar a publicação do contrato',
    });
    expect((cancel.body as PncpOperation).status).toBe('cancelada');
  });
});

describe('produção com segregação', () => {
  it('quem preparou não autoriza; a autoridade autoriza', async () => {
    // A liberação de produção só sai pelo papel da plataforma (gatilho no banco).
    const platform = new pg.Pool({ connectionString: t.db.platformUrl, max: 1 });
    await platform.query(
      `update core.integration_connections set production_enabled_at = now(),
         production_enabled_by = 'suporte@nexmind', environment = 'producao'
       where tenant_id = $1`,
      [tenantId],
    );
    await platform.end();
    await t.owner.query(
      `update contracts.pncp_operations set status = 'cancelada', finished_at = now() where tenant_id = $1
         and status not in ('cancelada')`,
      [tenantId],
    );
    const res = await prepare(CONTRATOS, {
      recordType: 'contrato',
      kind: 'incluir',
      contractId: contract.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const op = res.body as PncpOperation;
    expect(op.environment).toBe('producao');
    expect(op.status).toBe('aguardando_autorizacao');
    const notVerified = await t.post(PREFEITO, `/v1/pncp/operations/${op.id}/authorize`, {
      payloadHash: op.payloadHash,
    });
    expect(notVerified.status).toBe(409);
    expect(notVerified.body.detail).toMatch(/entes autorizados/);
    await t.owner.query(
      `update contracts.pncp_authorizations set verified_producao_at = now() where tenant_id = $1`,
      [tenantId],
    );
    const same = await t.post(CONTRATOS, `/v1/pncp/operations/${op.id}/authorize`, {
      payloadHash: op.payloadHash,
    });
    expect(same.status).toBe(403);
    const other = await t.post(PREFEITO, `/v1/pncp/operations/${op.id}/authorize`, {
      payloadHash: op.payloadHash,
    });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    expect((other.body as PncpOperation).authorizedByName).toMatch(/Prefeito/);
    void ADMIN;
  });
});
