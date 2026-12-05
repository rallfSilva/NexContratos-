import 'server-only';
import {
  AGENCY_SPHERES,
  type ExternalAgency,
  type Organization,
  type OrgUnit,
} from '@nexmind/contracts';
import { api } from '@/lib/api';
import type { AgencyOption, OrgOption } from './registration-form';

/** Entidades ativas com as unidades, e órgãos externos ativos, para o cadastro da ata. */
export async function registrationFormOptions(): Promise<{
  orgs: OrgOption[];
  agencies: AgencyOption[];
}> {
  const [orgs, units, agencies] = await Promise.all([
    api<{ items: Organization[] }>('/v1/organizations'),
    api<{ items: OrgUnit[] }>('/v1/org-units?status=active'),
    api<{ items: ExternalAgency[] }>('/v1/external-agencies?active=true'),
  ]);
  return {
    orgs: orgs.items
      .filter((o) => o.status === 'active')
      .map((o) => ({
        id: o.id,
        name: o.name,
        units: units.items
          .filter((u) => u.organizationId === o.id)
          .map((u) => ({ id: u.id, name: u.name })),
      })),
    agencies: agencies.items.map((a) => ({
      id: a.id,
      name: a.name,
      detail: [AGENCY_SPHERES[a.sphere], a.uf].filter(Boolean).join(' · '),
    })),
  };
}
