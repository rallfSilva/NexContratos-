import 'server-only';
import { DESIGNATION_ROLES, type ContractDetail } from '@nexmind/contracts';
import { api } from '@/lib/api';

/** Contrato e equipe vigente (gestor e fiscais) para escolher responsáveis. */
export async function contractTeam(contractId: string) {
  const c = await api<ContractDetail>(`/v1/contracts/${encodeURIComponent(contractId)}`);
  const team = (c.designations ?? [])
    .filter((d) => d.state === 'vigente')
    .map((d) => ({
      membershipId: d.membershipId,
      label: `${d.person} (${DESIGNATION_ROLES[d.role]})`,
    }));
  return { contract: c, team };
}
