import { isValidCnpj, uuidv7 } from '@nexmind/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { createDatabase, withTenantContext, type Transaction } from '../client.js';
import * as s from '../schema/index.js';
import {
  CONTRACT_MODULES,
  DEFAULT_SOD_RULES,
  DEV_PLANS,
  CONTRACTS_PERMISSIONS,
  CONTRACTS_ROLE_GRANTS,
  CORE_PERMISSIONS,
  PRODUCTS,
  SYSTEM_ROLES,
} from './catalog.js';
import { seedNorteContracts } from './contracts.js';
import { DEV_PLATFORM_USERS, devSubject } from './dev-identity.js';

/**
 * Dados de DESENVOLVIMENTO, todos fictícios e identificados como tal.
 * - Catálogos e clientes são gravados com o papel de plataforma (nexmind_platform).
 * - Dados institucionais são gravados com o papel da aplicação (nexmind_app), dentro do
 *   contexto RLS de cada cliente, exatamente como a API fará.
 */

export interface SeedOptions {
  platformUrl: string;
  appUrl: string;
}

export interface SeedResult {
  tenants: { slug: string; id: string; created: boolean }[];
}

/** Completa os 2 dígitos verificadores de uma base de 12 caracteres (CNPJ fictício). */
export function fictitiousCnpj(base12: string): string {
  for (let dv = 0; dv < 100; dv++) {
    const candidate = base12 + String(dv).padStart(2, '0');
    if (isValidCnpj(candidate)) return candidate;
  }
  throw new Error(`Base de CNPJ sem dígito válido: ${base12}`);
}

export interface DevTenant {
  slug: string;
  name: string;
  planCode: (typeof DEV_PLANS)[number]['code'];
  organizations: {
    key: string;
    name: string;
    legalName: string;
    cnpjBase: string;
    kind: string;
    isPrimary: boolean;
    parentKey?: string;
    units: {
      key: string;
      name: string;
      acronym: string;
      isManagingUnit?: boolean;
      parentKey?: string;
    }[];
  }[];
  users: { email: string; fullName: string; role: string; orgKey?: string; unitKey?: string }[];
}

/** Tipo da unidade pelo nome (mesma regra da migração 0004 para os dados existentes). */
const unitKind = (name: string) => {
  const n = name.toLowerCase();
  if (n.startsWith('secretaria')) return 'secretaria';
  if (n.startsWith('departamento')) return 'departamento';
  if (n.startsWith('coordena')) return 'coordenadoria';
  if (n.startsWith('divis')) return 'divisao';
  if (n.startsWith('setor')) return 'setor';
  return 'unidade_administrativa';
};

export const DEV_TENANTS: DevTenant[] = [
  {
    slug: 'exemplo-norte',
    name: '[FICTÍCIO] Prefeitura Municipal de Exemplo do Norte',
    planCode: 'dev-profissional',
    organizations: [
      {
        key: 'pm',
        name: 'Prefeitura de Exemplo do Norte',
        legalName: '[FICTÍCIO] Município de Exemplo do Norte',
        cnpjBase: '990000010001',
        kind: 'administracao_direta',
        isPrimary: true,
        units: [
          {
            key: 'semad',
            name: 'Secretaria Municipal de Administração',
            acronym: 'SEMAD',
            isManagingUnit: true,
          },
          {
            key: 'semad-contratos',
            name: 'Departamento de Contratos',
            acronym: 'DECON',
            parentKey: 'semad',
          },
          {
            key: 'semed',
            name: 'Secretaria Municipal de Educação',
            acronym: 'SEMED',
            isManagingUnit: true,
          },
          {
            key: 'semfaz',
            name: 'Secretaria Municipal de Fazenda',
            acronym: 'SEMFAZ',
            isManagingUnit: true,
          },
          { key: 'pgm', name: 'Procuradoria-Geral do Município', acronym: 'PGM' },
          { key: 'cgm', name: 'Controladoria-Geral do Município', acronym: 'CGM' },
        ],
      },
      {
        key: 'fms',
        name: 'Fundo Municipal de Saúde de Exemplo do Norte',
        legalName: '[FICTÍCIO] Fundo Municipal de Saúde de Exemplo do Norte',
        cnpjBase: '990000020001',
        kind: 'fundo',
        isPrimary: false,
        parentKey: 'pm',
        units: [
          {
            key: 'semsa',
            name: 'Secretaria Municipal de Saúde',
            acronym: 'SEMSA',
            isManagingUnit: true,
          },
          { key: 'ubs-centro', name: 'UBS Centro', acronym: 'UBS-C', parentKey: 'semsa' },
        ],
      },
    ],
    users: [
      {
        email: 'admin@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Ana Administradora',
        role: 'tenant_admin',
      },
      {
        email: 'prefeito@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Paulo Prefeito',
        role: 'competent_authority',
      },
      {
        email: 'gestor.saude@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Gabriela Gestora',
        role: 'contract_manager',
        orgKey: 'fms',
      },
      {
        email: 'fiscal.tecnico@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Fábio Fiscal Técnico',
        role: 'technical_inspector',
        orgKey: 'pm',
        unitKey: 'semed',
      },
      {
        email: 'fiscal.setorial@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Sara Fiscal Setorial',
        role: 'sector_inspector',
        orgKey: 'fms',
        unitKey: 'ubs-centro',
      },
      {
        email: 'fiscal.adm@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Artur Fiscal Administrativo',
        role: 'administrative_inspector',
      },
      {
        email: 'contratos@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Carla Contratos',
        role: 'contracts_office',
        // A área de contratos registra os contratos de toda a Prefeitura (entidade), não só do DECON.
        orgKey: 'pm',
      },
      {
        email: 'financeiro@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Fernando Financeiro',
        role: 'finance',
      },
      {
        // Segundo usuário do financeiro: quem registra a nota não a liquida (segregação de funções).
        email: 'tesouraria@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Tiago Tesouraria',
        role: 'finance',
      },
      {
        email: 'juridico@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Júlia Jurídico',
        role: 'legal',
      },
      {
        email: 'controle@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Cláudio Controle Interno',
        role: 'internal_control',
      },
      {
        email: 'consulta@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Vera Consulta',
        role: 'viewer',
      },
    ],
  },
  {
    slug: 'exemplo-sul',
    name: '[FICTÍCIO] Prefeitura Municipal de Exemplo do Sul',
    planCode: 'dev-essencial',
    organizations: [
      {
        key: 'pm',
        name: 'Prefeitura de Exemplo do Sul',
        legalName: '[FICTÍCIO] Município de Exemplo do Sul',
        cnpjBase: '990000030001',
        kind: 'administracao_direta',
        isPrimary: true,
        units: [
          {
            key: 'semad',
            name: 'Secretaria Municipal de Administração',
            acronym: 'SEMAD',
            isManagingUnit: true,
          },
          {
            key: 'semob',
            name: 'Secretaria Municipal de Obras',
            acronym: 'SEMOB',
            isManagingUnit: true,
          },
        ],
      },
    ],
    users: [
      {
        email: 'admin@sul.exemplo.invalid',
        fullName: '[FICTÍCIO] Sílvio Administrador',
        role: 'tenant_admin',
      },
      {
        email: 'gestor@sul.exemplo.invalid',
        fullName: '[FICTÍCIO] Gisele Gestora',
        role: 'contract_manager',
      },
      // Mesmo servidor com vínculo nos dois clientes (seletor de órgão).
      {
        email: 'consulta@norte.exemplo.invalid',
        fullName: '[FICTÍCIO] Vera Consulta',
        role: 'viewer',
      },
    ],
  },
];

async function seedCatalogs(platform: ReturnType<typeof drizzle>): Promise<void> {
  await platform
    .insert(s.products)
    .values([...PRODUCTS])
    .onConflictDoNothing();
  const contractsProduct = await platform
    .select()
    .from(s.products)
    .where(eq(s.products.code, 'contracts'));
  await platform
    .insert(s.productModules)
    .values(CONTRACT_MODULES.map((m) => ({ ...m, productId: contractsProduct[0]!.id })))
    .onConflictDoNothing();

  await platform
    .insert(s.permissions)
    .values(CORE_PERMISSIONS.map((p) => ({ ...p, moduleCode: 'core' })))
    .onConflictDoNothing();
  await platform
    .insert(s.permissions)
    .values([...CONTRACTS_PERMISSIONS])
    .onConflictDoNothing();

  for (const plan of DEV_PLANS) {
    await platform
      .insert(s.plans)
      .values({
        code: plan.code,
        name: plan.name,
        description: plan.description,
        maxUsers: plan.maxUsers,
        maxStorageBytes: plan.maxStorageBytes,
      })
      .onConflictDoNothing();
    const [row] = await platform.select().from(s.plans).where(eq(s.plans.code, plan.code));
    const modules = await platform
      .select()
      .from(s.productModules)
      .where(inArray(s.productModules.code, [...plan.modules]));
    await platform
      .insert(s.planModules)
      .values(modules.map((m) => ({ planId: row!.id, productModuleId: m.id })))
      .onConflictDoNothing();
  }
}

async function seedTenantSaas(
  platform: ReturnType<typeof drizzle>,
  tenantId: string,
  planCode: string,
): Promise<void> {
  const [plan] = await platform.select().from(s.plans).where(eq(s.plans.code, planCode));
  const [product] = await platform
    .select()
    .from(s.products)
    .where(eq(s.products.code, 'contracts'));
  const modules = await platform
    .select({ id: s.productModules.id })
    .from(s.planModules)
    .innerJoin(s.productModules, eq(s.productModules.id, s.planModules.productModuleId))
    .where(eq(s.planModules.planId, plan!.id));

  await platform
    .insert(s.subscriptions)
    .values({ tenantId, planId: plan!.id, status: 'active', startsOn: '2026-12-01' });
  await platform.insert(s.tenantProducts).values({ tenantId, productId: product!.id });
  await platform
    .insert(s.tenantModules)
    .values(modules.map((m) => ({ tenantId, productModuleId: m.id, source: 'plan' })));
  if (plan!.maxUsers !== null) {
    await platform
      .insert(s.tenantLimits)
      .values({ tenantId, limitCode: 'users', limitValue: plan!.maxUsers });
  }
}

async function seedInstitutional(
  tx: Transaction,
  tenantId: string,
  def: DevTenant,
  knownUsers: Map<string, string>,
): Promise<void> {
  // Entidades (CNPJ) e unidades
  const orgIds = new Map<string, string>();
  for (const org of def.organizations) {
    const id = uuidv7();
    orgIds.set(org.key, id);
    await tx.insert(s.organizations).values({
      id,
      tenantId,
      parentOrganizationId: org.parentKey ? orgIds.get(org.parentKey) : null,
      name: org.name,
      legalName: org.legalName,
      cnpj: fictitiousCnpj(org.cnpjBase),
      kind: org.kind,
      isPrimary: org.isPrimary,
      power: 'executivo',
      uf: 'RR',
    });
  }
  const unitIds = new Map<string, string>();
  for (const org of def.organizations) {
    for (const unit of org.units) {
      const id = uuidv7();
      unitIds.set(unit.key, id);
      await tx.insert(s.organizationalUnits).values({
        id,
        tenantId,
        organizationId: orgIds.get(org.key)!,
        parentId: unit.parentKey ? unitIds.get(unit.parentKey) : null,
        name: unit.name,
        acronym: unit.acronym,
        kind: unitKind(unit.name),
        isManagingUnit: unit.isManagingUnit ?? false,
      });
    }
  }

  // Perfis padrão e permissões
  const permissionRows = await tx.select().from(s.permissions);
  const permissionByCode = new Map(permissionRows.map((p) => [p.code, p.id]));
  const roleIds = new Map<string, string>();
  for (const role of SYSTEM_ROLES) {
    const id = uuidv7();
    roleIds.set(role.code, id);
    await tx
      .insert(s.roles)
      .values({ id, tenantId, code: role.code, name: role.name, isSystem: true });
    await tx.insert(s.rolePermissions).values(
      [...role.permissions, ...(CONTRACTS_ROLE_GRANTS[role.code] ?? [])].map((code) => ({
        tenantId,
        roleId: id,
        permissionId: permissionByCode.get(code)!,
      })),
    );
  }

  await tx.insert(s.sodRules).values(DEFAULT_SOD_RULES.map((r) => ({ ...r, tenantId })));

  // Categorias e características contratuais padrão (mesma função usada pela migração 0006).
  await tx.execute(sql`select contracts.seed_default_classifications(${tenantId}::uuid)`);
  // Modelos de checklist padrão da fiscalização (mesma função usada pela migração 0009).
  await tx.execute(sql`select contracts.seed_default_checklists(${tenantId}::uuid)`);
  // Tipos de retenção padrão, sem alíquota (mesma função usada pela migração 0010).
  await tx.execute(sql`select contracts.seed_default_withholding_types(${tenantId}::uuid)`);
  // Tipos, limites, fluxos e índices das alterações contratuais (mesma função da migração 0012).
  await tx.execute(sql`select contracts.seed_change_defaults(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_change_templates(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_price_registration_defaults(${tenantId}::uuid)`);
  // Categorias documentais padrão e correspondência com os tipos (mesma função da migração 0020).
  await tx.execute(sql`select contracts.seed_document_categories(${tenantId}::uuid)`);
  await tx.execute(sql`select contracts.seed_workflow_definitions(${tenantId}::uuid)`);

  // Usuários (identidade global), vínculos e perfis
  const membershipByEmail = new Map<string, string>();
  for (const u of def.users) {
    let userId = knownUsers.get(u.email);
    if (!userId) {
      userId = uuidv7();
      // Torna a linha nova visível para o RETURNING (política users_visible).
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      const inserted = await tx
        .insert(s.users)
        .values({
          id: userId,
          keycloakSubject: devSubject(u.email),
          email: u.email,
          fullName: u.fullName,
          status: 'active',
        })
        .onConflictDoNothing()
        .returning({ id: s.users.id });
      if (!inserted[0]) {
        throw new Error(
          `Usuário ${u.email} já existe de uma execução anterior parcial; rode pnpm dev:reset.`,
        );
      }
      knownUsers.set(u.email, userId);
    }

    const membershipId = uuidv7();
    membershipByEmail.set(u.email, membershipId);
    await tx.insert(s.memberships).values({
      id: membershipId,
      tenantId,
      userId,
      status: 'active',
      activatedAt: new Date(),
      organizationalUnitId: u.unitKey ? unitIds.get(u.unitKey) : null,
      jobTitle: SYSTEM_ROLES.find((r) => r.code === u.role)!.name,
    });
    await tx.insert(s.userRoles).values({
      tenantId,
      membershipId,
      roleId: roleIds.get(u.role)!,
      organizationId: u.orgKey ? orgIds.get(u.orgKey) : null,
      organizationalUnitId: u.unitKey ? unitIds.get(u.unitKey) : null,
    });
  }
  await tx.execute(sql`select set_config('app.user_id', '', true)`);

  if (def.slug === 'exemplo-norte') {
    await seedNorteContracts(tx, {
      tenantId,
      cnpj: fictitiousCnpj,
      orgIds,
      unitIds,
      membershipByEmail,
    });
  }

  await tx.insert(s.tenantSettings).values([
    { tenantId, key: 'locale.timezone', value: 'America/Sao_Paulo' },
    { tenantId, key: 'security.mfa_required_for_all', value: false },
  ]);
}

export async function seedDevelopment(options: SeedOptions): Promise<SeedResult> {
  const platformPool = new pg.Pool({ connectionString: options.platformUrl, max: 1 });
  const platform = drizzle(platformPool, { casing: 'snake_case' });
  const { db, pool } = createDatabase({
    connectionString: options.appUrl,
    applicationName: 'nexmind-seed',
    max: 1,
  });
  const result: SeedResult = { tenants: [] };
  const knownUsers = new Map<string, string>();

  try {
    await seedCatalogs(platform);
    await platform
      .insert(s.platformUsers)
      .values(
        DEV_PLATFORM_USERS.map((u) => ({
          keycloakSubject: devSubject(u.email),
          email: u.email,
          fullName: u.fullName,
          role: u.role,
        })),
      )
      .onConflictDoNothing();

    for (const def of DEV_TENANTS) {
      const [existing] = await platform
        .select()
        .from(s.tenants)
        .where(eq(s.tenants.slug, def.slug));
      if (existing) {
        result.tenants.push({ slug: def.slug, id: existing.id, created: false });
        continue;
      }
      const [tenant] = await platform
        .insert(s.tenants)
        .values({ slug: def.slug, name: def.name, sphere: 'municipal', status: 'active' })
        .returning();
      await seedTenantSaas(platform, tenant!.id, def.planCode);
      await withTenantContext(db, { tenantId: tenant!.id }, (tx) =>
        seedInstitutional(tx, tenant!.id, def, knownUsers),
      );
      result.tenants.push({ slug: def.slug, id: tenant!.id, created: true });
    }
  } finally {
    await platformPool.end();
    await pool.end();
  }
  return result;
}
