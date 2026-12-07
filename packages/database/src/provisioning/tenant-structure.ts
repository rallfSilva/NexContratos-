import { uuidv7 } from '@nexmind/shared';
import { sql } from 'drizzle-orm';
import type { Transaction } from '../client.js';
import * as s from '../schema/index.js';
import { CONTRACTS_ROLE_GRANTS, DEFAULT_SOD_RULES, SYSTEM_ROLES } from '../seed/catalog.js';

/**
 * Estrutura inicial de um órgão: perfis de sistema com permissões, regras de segregação e os
 * catálogos padrão (classificações, checklists, retenções, alterações, atas, categorias
 * documentais e fluxos). Usada pelo seed de desenvolvimento e pelo provisionamento do Painel
 * NexMind (fase 14). Roda com o papel da aplicação, dentro do contexto RLS do órgão.
 */
export async function createTenantStructure(
  tx: Transaction,
  tenantId: string,
): Promise<Map<string, string>> {
  const permissionRows = await tx.select().from(s.permissions);
  const permissionByCode = new Map(permissionRows.map((p) => [p.code, p.id]));
  const roleIds = new Map<string, string>();
  for (const role of SYSTEM_ROLES) {
    const id = uuidv7();
    roleIds.set(role.code, id);
    await tx
      .insert(s.roles)
      .values({ id, tenantId, code: role.code, name: role.name, isSystem: true });
    const codes = [...role.permissions, ...(CONTRACTS_ROLE_GRANTS[role.code] ?? [])];
    await tx.insert(s.rolePermissions).values(
      codes.map((code) => {
        const permissionId = permissionByCode.get(code);
        if (!permissionId) throw new Error(`Permissão ${code} ausente do catálogo`);
        return { tenantId, roleId: id, permissionId };
      }),
    );
  }

  await tx.insert(s.sodRules).values(DEFAULT_SOD_RULES.map((r) => ({ ...r, tenantId })));

  // Mesmas funções usadas pelas migrações que criaram cada catálogo.
  await tx.execute(sql`select contracts.seed_default_classifications(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_default_checklists(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_default_withholding_types(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_change_defaults(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_change_templates(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_price_registration_defaults(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_document_categories(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_workflow_definitions(${tenantId}::uuid)`);
  return roleIds;
}
