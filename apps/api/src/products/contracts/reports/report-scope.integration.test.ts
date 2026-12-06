import { computeReportScope } from '@nexmind/database/reports';
import { sql } from '@nexmind/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { DocumentAccess } from '../documents/document-access.service';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';
import { WorkflowEngine } from '../workflows/workflow-engine.service';
import { sqlRunner } from './report-center.controller';

/**
 * O alcance dos relatórios (`computeReportScope`, usado também pelo worker nos agendamentos)
 * precisa devolver exatamente o que as telas mostram (`ContractAccess`, `DocumentAccess` e a
 * visibilidade dos processos do fluxo), para cada perfil de exemplo.
 */
const USERS = [
  'admin@norte.exemplo.invalid',
  'contratos@norte.exemplo.invalid',
  'gestor.saude@norte.exemplo.invalid',
  'fiscal.tecnico@norte.exemplo.invalid',
  'fiscal.adm@norte.exemplo.invalid',
  'juridico@norte.exemplo.invalid',
  'consulta@norte.exemplo.invalid',
  'controle@norte.exemplo.invalid',
];

let t: InspectionTestApp;

beforeAll(async () => {
  t = await startInspectionTestApp();
  // um documento avulso restrito, para o nível de acesso pesar na comparação
  await t.owner
    .query(
      `
    insert into contracts.general_documents (tenant_id, kind, title, access_level)
    select id, 'oficio', 'Ofício restrito de teste', 'restrito' from core.tenants
    where slug = 'exemplo-norte'`,
    )
    .catch(() => undefined);
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('alcance dos relatórios', () => {
  it('é igual à visibilidade das telas para cada perfil', async () => {
    const db = t.app.get(TenantDb);
    const contracts = t.app.get(ContractAccess);
    const documents = t.app.get(DocumentAccess);
    const engine = t.app.get(WorkflowEngine);
    const tenant = await t.one<{ id: string; name: string }>(
      `select id, name from core.tenants where slug = 'exemplo-norte'`,
    );
    for (const email of USERS) {
      const m = await t.one<{ id: string; user_id: string }>(
        `select m.id, m.user_id from core.memberships m join core.users u on u.id = m.user_id
         where m.tenant_id = $1 and u.email = $2`,
        [tenant.id, email],
      );
      const ctx: TenantRequestContext = {
        userId: m.user_id,
        tenantId: tenant.id,
        tenantSlug: 'exemplo-norte',
        tenantName: tenant.name,
        membershipId: m.id,
        correlationId: undefined,
        ip: undefined,
        userAgent: undefined,
      };
      await db.run(ctx, async (tx) => {
        const shared = await computeReportScope(sqlRunner(tx), m.id, {
          contracts: true,
          documents: true,
          instances: true,
        });
        const ids = async (q: ReturnType<typeof sql>) =>
          (await tx.execute<{ id: string }>(q)).rows.map((r) => r.id).sort();

        const v = await contracts.visibility(tx, ctx).catch(() => null);
        const apiContracts = v
          ? await ids(
              sql`select c.id from contracts.contracts c where c.deleted_at is null and ${v.where}`,
            )
          : [];
        const sharedContracts =
          shared.contractIds ??
          (await ids(sql`select id from contracts.contracts where deleted_at is null`));
        expect([...sharedContracts].sort(), `contratos de ${email}`).toEqual(apiContracts);

        const dv = await documents.visibility(tx, ctx).catch(() => null);
        const apiDocs = dv
          ? await ids(sql`select i.id from contracts.document_index i where ${dv}`)
          : [];
        expect([...(shared.documentIds ?? [])].sort(), `documentos de ${email}`).toEqual(apiDocs);

        const iv = await engine.instanceVisibility(tx, ctx, dv ?? sql`false`);
        const apiInstances = await ids(
          sql`select w.id from contracts.workflow_instances w where ${iv}`,
        );
        expect([...(shared.instanceIds ?? [])].sort(), `processos de ${email}`).toEqual(
          apiInstances,
        );
      });
    }
  });
});
