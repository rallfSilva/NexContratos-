import 'server-only';
import type { Organization, OrgUnit } from '@nexmind/contracts';
import { api } from '@/lib/api';
import { flattenTree } from './tree';

/** Entidades ativas e unidades ativas (em ordem de árvore) para os seletores do formulário. */
export async function unitFormOptions() {
  const [orgs, units] = await Promise.all([
    api<{ items: Organization[] }>('/v1/organizations'),
    api<{ items: OrgUnit[] }>('/v1/org-units?status=active'),
  ]);
  return {
    organizations: orgs.items
      .filter((o) => o.status === 'active')
      .map((o) => ({ id: o.id, name: o.name })),
    units: flattenTree(units.items).map((u) => ({
      id: u.id,
      name: u.acronym ? `${u.name} (${u.acronym})` : u.name,
      organizationId: u.organizationId,
      depth: u.depth,
    })),
  };
}
