import 'server-only';
import type {
  ContractClassifications,
  Organization,
  OrgUnit,
  SupplierList,
} from '@nexmind/contracts';
import { api } from '@/lib/api';
import type { OrgOption } from './contract-form';

/** Entidades e unidades ativas, fornecedores ativos e catálogos de classificação para os seletores. */
export async function contractFormOptions() {
  const [orgs, units, suppliers, classifications] = await Promise.all([
    api<{ items: Organization[] }>('/v1/organizations'),
    api<{ items: OrgUnit[] }>('/v1/org-units?status=active'),
    api<SupplierList>('/v1/suppliers?situacao=active&limit=200'),
    api<ContractClassifications>('/v1/contract-classifications'),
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
    categories: classifications.categories
      .filter((c) => c.active)
      .map((c) => ({ id: c.id, name: c.name })),
    characteristics: classifications.characteristics
      .filter((c) => c.active)
      .map((c) => ({ id: c.id, name: c.name })),
  };
}
