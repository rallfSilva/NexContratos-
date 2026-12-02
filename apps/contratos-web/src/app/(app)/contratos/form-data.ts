import 'server-only';
import type { Organization, OrgUnit, SupplierList } from '@nexmind/contracts';
import { api } from '@/lib/api';
import type { OrgOption } from './contract-form';

/** Entidades ativas com as unidades ativas e fornecedores ativos para os seletores do formulário. */
export async function contractFormOptions() {
  const [orgs, units, suppliers] = await Promise.all([
    api<{ items: Organization[] }>('/v1/organizations'),
    api<{ items: OrgUnit[] }>('/v1/org-units?status=active'),
    api<SupplierList>('/v1/suppliers?situacao=active&limit=200'),
  ]);
  return {
    orgs: orgs.items
      .filter((o) => o.status === 'active')
      .map((o): OrgOption => ({
        id: o.id,
        name: o.name,
        units: units.items
          .filter((u) => u.organizationId === o.id)
          .map((u) => ({ id: u.id, name: u.name, acronym: u.acronym })),
      })),
    suppliers: suppliers.items.map((s) => ({ id: s.id, name: s.name, document: s.document })),
  };
}
