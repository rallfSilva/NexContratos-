import { Controller, Get, Query } from '@nestjs/common';
import {
  SEARCH_TYPES,
  searchQuerySchema,
  type SearchHit,
  type SearchResult,
  type SearchType,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { AnyMember } from '../../common/policy/access-policy.decorators';
import { parseQuery } from '../../common/validation/zod';
import { AccessService } from '../access/access.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';
import { ExtensionRegistry } from '../extensions/extension-registry';

interface Provider {
  type: SearchType;
  /** Permissão exigida; sem ela o tipo nem é consultado. */
  permission: string;
  run: (tx: Transaction, pattern: string, limit: number) => Promise<SearchHit[]>;
}

/** Provedores do core. Os produtos registram os seus no `ExtensionRegistry`. */
const PROVIDERS: Provider[] = [
  {
    type: 'usuarios',
    permission: 'core:user:read',
    async run(tx, pattern, limit) {
      const { rows } = await tx.execute<{
        id: string;
        full_name: string;
        job_title: string | null;
      }>(sql`
        select u.id, u.full_name, m.job_title
        from core.memberships m join core.users u on u.id = m.user_id
        where u.full_name ilike ${pattern} escape '\\' or u.email ilike ${pattern} escape '\\'
        order by u.full_name limit ${limit}
      `);
      return rows.map((r) => ({
        type: 'usuarios',
        id: r.id,
        title: r.full_name,
        subtitle: r.job_title,
        href: `/usuarios?busca=${encodeURIComponent(r.full_name)}`,
      }));
    },
  },
  {
    type: 'unidades',
    permission: 'core:org_unit:read',
    async run(tx, pattern, limit) {
      const { rows } = await tx.execute<{ id: string; name: string; org: string }>(sql`
        select u.id, u.name, o.name as org
        from core.organizational_units u
        join core.organizations o on o.tenant_id = u.tenant_id and o.id = u.organization_id
        where u.name ilike ${pattern} escape '\\' or coalesce(u.acronym, '') ilike ${pattern} escape '\\'
        order by u.name limit ${limit}
      `);
      return rows.map((r) => ({
        type: 'unidades',
        id: r.id,
        title: r.name,
        subtitle: r.org,
        href: '/unidades',
      }));
    },
  },
];

@Controller({ path: 'search', version: '1' })
export class SearchController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly extensions: ExtensionRegistry,
  ) {}

  /**
   * Busca no órgão da requisição (RLS) e apenas nos tipos que o perfil pode ler.
   * O texto vira padrão ILIKE com curingas escapados; nunca é interpolado.
   */
  @Get()
  @AnyMember()
  search(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<SearchResult> {
    const q = parseQuery(searchQuerySchema, raw);
    const pattern = `%${q.q.replace(/[%_\\]/g, '\\$&')}%`;
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      const groups = [];
      for (const p of PROVIDERS) {
        if (!perms.has(p.permission)) continue;
        const items = await p.run(tx, pattern, q.limit);
        groups.push({ type: p.type, label: SEARCH_TYPES[p.type], items });
      }
      const ctx = { tx, tenant, permissions: perms };
      const available = new Set<SearchType>(PROVIDERS.map((p) => p.type));
      for (const p of this.extensions.search) {
        available.add(p.type);
        if (!(await p.allowed(ctx))) continue;
        const items = await p.run(ctx, pattern, q.limit);
        groups.push({ type: p.type, label: SEARCH_TYPES[p.type], items });
      }
      const unavailable = (Object.keys(SEARCH_TYPES) as SearchType[])
        .filter((t) => !available.has(t))
        .map((t) => ({ type: t, label: SEARCH_TYPES[t] }));
      return { query: q.q, groups, unavailable };
    });
  }
}
