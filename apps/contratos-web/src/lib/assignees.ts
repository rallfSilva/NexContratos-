import 'server-only';
import type { OrgUnit, Page, RoleSummary, UserSummary } from '@nexmind/contracts';
import { api } from './api';
import { load } from './load';

export interface AssigneeOptions {
  people: { id: string; label: string }[];
  roles: { id: string; label: string }[];
  units: { id: string; label: string }[];
}

/**
 * Pessoas (vínculos ativos), perfis e unidades do órgão para escolher responsáveis e
 * destinatários. Sem a leitura do cadastro (perfil sem acesso), a lista vem vazia e a tela pede
 * o identificador.
 */
export async function assigneeOptions(): Promise<AssigneeOptions> {
  const [people, roles, units] = await Promise.all([
    load(() => api<Page<UserSummary>>('/v1/users?status=active&pageSize=100')),
    load(() => api<{ items: RoleSummary[] }>('/v1/roles')),
    load(() => api<{ items: OrgUnit[] }>('/v1/org-units')),
  ]);
  return {
    people: (people.data?.items ?? []).map((u) => ({
      id: u.membershipId,
      label: `${u.fullName}${u.unit ? ` · ${u.unit}` : ''}`,
    })),
    roles: (roles.data?.items ?? [])
      .filter((r) => !r.archived)
      .map((r) => ({ id: r.id, label: r.name })),
    units: (units.data?.items ?? []).map((u) => ({ id: u.id, label: u.name })),
  };
}
