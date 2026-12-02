import 'server-only';
import type { Organization, OrgUnit, RoleSummary } from '@nexmind/contracts';
import { api } from '@/lib/api';
import { flattenTree } from '../unidades/tree';

export interface ScopeOption {
  value: string;
  label: string;
}

/** Perfis ativos, alcances possíveis (órgão, entidade, unidade) e unidades para lotação. */
export async function accessOptions() {
  const [roles, orgs, units] = await Promise.all([
    api<{ items: RoleSummary[] }>('/v1/roles'),
    api<{ items: Organization[] }>('/v1/organizations'),
    api<{ items: OrgUnit[] }>('/v1/org-units?status=active'),
  ]);
  const activeOrgs = orgs.items.filter((o) => o.status === 'active');
  const scopes: ScopeOption[] = [{ value: '', label: 'Órgão inteiro' }];
  const lotacao: ScopeOption[] = [];
  for (const o of activeOrgs) {
    scopes.push({ value: `org:${o.id}`, label: `Entidade: ${o.name}` });
    for (const u of flattenTree(units.items.filter((x) => x.organizationId === o.id))) {
      const name = `${' '.repeat(u.depth + 1)}${u.name}${u.acronym ? ` (${u.acronym})` : ''}`;
      scopes.push({ value: `unit:${u.id}`, label: name });
      lotacao.push({ value: u.id, label: `${o.name} · ${' '.repeat(u.depth)}${u.name}` });
    }
  }
  return {
    roles: roles.items.map((r) => ({ id: r.id, name: r.name, description: r.description })),
    scopes,
    lotacao,
  };
}

export type AccessOptions = Awaited<ReturnType<typeof accessOptions>>;
