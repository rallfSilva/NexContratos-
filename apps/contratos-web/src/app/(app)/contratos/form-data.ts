import 'server-only';
import type { SupplierList } from '@nexmind/contracts';
import { api } from '@/lib/api';
import type { OrgOption } from './contract-form';

/** Entidades com unidades e fornecedores ativos para os seletores do formulário. */
export async function contractFormOptions() {
  const [orgs, suppliers] = await Promise.all([
    api<{ items: OrgOption[] }>('/v1/organizations'),
    api<SupplierList>('/v1/suppliers?situacao=active&limit=200'),
  ]);
  return {
    orgs: orgs.items.map((o) => ({ id: o.id, name: o.name, units: o.units })),
    suppliers: suppliers.items.map((s) => ({ id: s.id, name: s.name, document: s.document })),
  };
}
