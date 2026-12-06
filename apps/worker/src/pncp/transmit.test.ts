import { createHash } from 'node:crypto';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { FakePncp, PncpClient, canonicalJson } from '@nexmind/shared/pncp';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type PncpRequestPlan,
  type TransmitDeps,
  processOperation,
  reconcilePending,
} from './transmit.js';

/** Fase 11, entrega 5: envio ao PNCP simulado, sem duplicar e com conferência. */
let db: TestDatabase;
let app: pg.Pool;
let su: pg.Pool;
let norte: string;
let user: string;
let cnpj: string;
let orgId: string;
const contracts: { id: string; number: string; year: number; supplier: string }[] = [];

const fake = new FakePncp();
const objects = new Map<string, Buffer>();
const pdf = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

const deps = (credential = true, timeoutMs = 2000): TransmitDeps => ({
  pool: app,
  client: new PncpClient({
    credentials: () => (credential ? fake.credentials : null),
    fetch: fake.fetch,
    timeoutMs,
  }),
  getObject: async (bucket, key) => {
    const o = objects.get(`${bucket}/${key}`);
    if (!o) throw new Error('objeto ausente');
    return o;
  },
});

async function storeDocument(contractId: string): Promise<string> {
  const key = `${norte}/2026-12/${contractId}.pdf`;
  objects.set(`nexmind-files/${key}`, pdf);
  const { rows } = await su.query<{ id: string }>(
    `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type, size_bytes, sha256, status)
     values ($1, 'nexmind-files', $2, 'contrato.pdf', 'application/pdf', $3, $4, 'stored') returning id`,
    [norte, key, pdf.length, createHash('sha256').update(pdf).digest('hex')],
  );
  await su.query(
    `insert into contracts.contract_documents (tenant_id, contract_id, kind, title, file_id, stage)
     values ($1, $2, 'contrato_assinado', 'Contrato assinado', $3, 'assinado')`,
    [norte, contractId, rows[0]!.id],
  );
  return rows[0]!.id;
}

function contractPlan(c: (typeof contracts)[number], fileId: string | null): PncpRequestPlan {
  return {
    method: 'POST',
    path: `/v1/orgaos/${cnpj}/contratos`,
    body: {
      cnpjCompra: cnpj,
      anoCompra: 2026,
      sequencialCompra: 45,
      tipoContratoId: 1,
      numeroContratoEmpenho: c.number,
      anoContrato: c.year,
      niFornecedor: c.supplier,
      objetoContrato: 'Objeto de teste',
    },
    ...(fileId
      ? {
          file: {
            fileId,
            title: 'Contrato assinado',
            typeCode: '12',
            sha256: null,
            field: 'arquivo' as const,
            mode: 'after' as const,
          },
        }
      : {}),
    reconcile: {
      by: 'contratos_da_contratacao',
      path: `/v1/orgaos/${cnpj}/contratos/contratacao/2026/45`,
      match: {
        orgao: cnpj,
        numeroContratoEmpenho: c.number,
        anoContrato: c.year,
        niFornecedor: c.supplier,
      },
    },
  };
}

async function operation(
  contractId: string,
  plan: PncpRequestPlan,
  extra: { kind?: string; recordId?: string; hash?: string } = {},
): Promise<string> {
  const hash = extra.hash ?? createHash('sha256').update(canonicalJson(plan)).digest('hex');
  const { rows } = await su.query<{ id: string }>(
    `insert into contracts.pncp_operations (tenant_id, environment, kind, record_type, entity_key,
       organization_id, contract_id, record_id, status, payload, payload_hash, source_stamp,
       justification, prepared_by, authorized_by, authorized_at)
     values ($1, 'treinamento', $2, 'contrato', $3, $4, $5, $6, 'autorizada', $7, $8, $8, $9, $10, $10, now())
     returning id`,
    [
      norte,
      extra.kind ?? 'incluir',
      `contrato:${contractId}`,
      orgId,
      contractId,
      extra.recordId ?? null,
      JSON.stringify(plan),
      hash,
      extra.kind && extra.kind !== 'incluir' ? 'Justificativa de teste do envio' : null,
      user,
    ],
  );
  return rows[0]!.id;
}

const state = async (id: string) =>
  (
    await su.query<{ status: string; result_message: string; record_id: string | null }>(
      'select status, result_message, record_id from contracts.pncp_operations where id = $1',
      [id],
    )
  ).rows[0]!;

beforeAll(async () => {
  db = await startTestDatabase();
  app = new pg.Pool({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 2 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  user = (
    await su.query<{ id: string }>(
      `select id from core.users where email = 'contratos@norte.exemplo.invalid'`,
    )
  ).rows[0]!.id;
  const { rows } = await su.query<{
    id: string;
    number: string;
    year: number;
    supplier: string;
    organization_id: string;
    cnpj: string;
  }>(
    `select c.id, c.number, c.year, s.document as supplier, c.organization_id, o.cnpj
     from contracts.contracts c join contracts.suppliers s on s.id = c.supplier_id
     join core.organizations o on o.id = c.organization_id
     where c.tenant_id = $1 and c.deleted_at is null order by o.cnpj, c.number limit 6`,
    [norte],
  );
  const first = rows[0]!;
  cnpj = first.cnpj;
  orgId = first.organization_id;
  contracts.push(...rows.filter((r) => r.organization_id === orgId));
  fake.entes = [cnpj];
  fake.addPurchase(cnpj, 2026, 45);
}, 240_000);

afterAll(async () => {
  await app?.end();
  await su?.end();
  await db?.stop();
});

describe('envio ao PNCP', () => {
  it('inclui o contrato, envia o arquivo e grava os registros', async () => {
    const c = contracts[0]!;
    const fileId = await storeDocument(c.id);
    const id = await operation(c.id, contractPlan(c, fileId));
    const out = await processOperation(deps(), { tenantId: norte, operationId: id });
    expect(out?.status, out?.message).toBe('publicada');
    const s = await state(id);
    expect(s.status).toBe('publicada');
    const records = await su.query<{
      record_type: string;
      control_number: string | null;
      child_sequence: number | null;
    }>(
      `select record_type, control_number, child_sequence from contracts.pncp_records
       where contract_id = $1 order by record_type`,
      [c.id],
    );
    expect(records.rows.map((r) => r.record_type)).toEqual(['contrato', 'documento_contrato']);
    expect(records.rows[0]!.control_number).toMatch(new RegExp(`^${cnpj}-2-\\d{6}/${c.year}$`));
    const local = await su.query<{ pncp_control_number: string; pncp_url: string }>(
      'select pncp_control_number, pncp_url from contracts.contracts where id = $1',
      [c.id],
    );
    expect(local.rows[0]!.pncp_url).toContain('treina.pncp.gov.br/app/contratos/');
    const upload = fake.calls.find((call) => call.path.endsWith('/arquivos'));
    expect(upload?.headers['titulo-documento']).toBe('Contrato assinado');
    expect(upload?.headers['tipo-documento-id']).toBe('12');
    // Repetir o job não envia de novo.
    const before = fake.calls.length;
    expect(await processOperation(deps(), { tenantId: norte, operationId: id })).toBeNull();
    expect(fake.calls.length).toBe(before);
  });

  it('conteúdo alterado depois da autorização não é enviado', async () => {
    const c = contracts[1]!;
    const id = await operation(c.id, contractPlan(c, null), { hash: 'f'.repeat(64) });
    const before = fake.calls.length;
    await processOperation(deps(), { tenantId: norte, operationId: id });
    expect(fake.calls.length).toBe(before);
    expect((await state(id)).status).toBe('falha');
    await su.query(`update contracts.pncp_operations set status = 'cancelada' where id = $1`, [id]);
  });

  it('sem credencial: falha clara, nada sai', async () => {
    const c = contracts[1]!;
    const id = await operation(c.id, contractPlan(c, null));
    const out = await processOperation(deps(false), { tenantId: norte, operationId: id });
    expect(out?.status).toBe('falha');
    expect(out?.message).toMatch(/pendente de credencial/);
    await su.query(`update contracts.pncp_operations set status = 'cancelada' where id = $1`, [id]);
  });

  it('PNCP recusa (422): rejeitada com a mensagem do PNCP', async () => {
    const c = contracts[1]!;
    const plan = contractPlan(c, null);
    plan.body = { ...plan.body, sequencialCompra: 999 };
    const id = await operation(c.id, plan);
    const out = await processOperation(deps(), { tenantId: norte, operationId: id });
    expect(out).toMatchObject({ status: 'rejeitada', httpStatus: 422 });
    expect(out?.message).toMatch(/Contratação não encontrada/);
  });

  it('conexão recusada antes do envio: falha, sem registro no PNCP', async () => {
    const c = contracts[1]!;
    const id = await operation(c.id, contractPlan(c, null));
    fake.failNext(/^POST .*\/contratos$/, { type: 'refused' });
    const out = await processOperation(deps(), { tenantId: norte, operationId: id });
    expect(out?.status).toBe('falha');
    expect(out?.message).toMatch(/não foi enviado/);
    await su.query(`update contracts.pncp_operations set status = 'cancelada' where id = $1`, [id]);
  });

  it('tempo esgotado depois de gravar: a conferência acha o registro e não duplica', async () => {
    const c = contracts[1]!;
    const id = await operation(c.id, contractPlan(c, null));
    fake.failNext(/^POST .*\/contratos$/, { type: 'timeout_after_write' });
    const before = [...fake.records.values()].filter((r) => r.kind === 'contrato').length;
    const out = await processOperation(deps(true, 300), { tenantId: norte, operationId: id });
    expect(out?.status, out?.message).toBe('publicada');
    const after = [...fake.records.values()].filter((r) => r.kind === 'contrato').length;
    expect(after).toBe(before + 1);
    const attempts = await su.query<{ step: string; outcome: string }>(
      'select step, outcome from contracts.pncp_operation_attempts where operation_id = $1 order by started_at',
      [id],
    );
    expect(attempts.rows).toEqual([
      { step: 'envio', outcome: 'incerta' },
      { step: 'reconciliacao', outcome: 'encontrado' },
    ]);
  });

  it('incerta sem registro no PNCP: a conferência posterior libera novo envio', async () => {
    const c = contracts[2] ?? contracts[1]!;
    const plan = contractPlan(c, null);
    const id = await operation(c.id, plan);
    fake.failNext(/^POST .*\/contratos$/, { type: 'status', status: 503 });
    const out = await processOperation(deps(), { tenantId: norte, operationId: id });
    expect(out?.status).toBe('incerta');
    // Sem idade mínima no teste (em produção, 5 minutos depois do envio).
    const done = await reconcilePending(deps(), 0);
    expect(done).toBe(1);
    expect((await state(id)).status).toBe('falha');
  });

  it('exclusão marca o registro como excluído', async () => {
    const c = contracts[0]!;
    const rec = (
      await su.query<{ id: string; year: number; sequence: number }>(
        `select id, year, sequence from contracts.pncp_records where contract_id = $1 and record_type = 'contrato'`,
        [c.id],
      )
    ).rows[0]!;
    const plan: PncpRequestPlan = {
      method: 'DELETE',
      path: `/v1/orgaos/${cnpj}/contratos/${rec.year}/${rec.sequence}`,
      body: { justificativa: 'Publicado por engano em teste' },
    };
    const id = await operation(c.id, plan, { kind: 'excluir', recordId: rec.id });
    const out = await processOperation(deps(), { tenantId: norte, operationId: id });
    expect(out?.status, out?.message).toBe('publicada');
    const r = await su.query<{ status: string }>(
      'select status from contracts.pncp_records where id = $1',
      [rec.id],
    );
    expect(r.rows[0]!.status).toBe('excluido');
  });
});
