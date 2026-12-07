import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../infra/database/database.module';

export interface ResolvedMembership {
  membershipId: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  /** Situação do órgão: `suspended` entra só para consultar (fase 14). */
  tenantStatus: string;
}

export interface ResolvedIdentity {
  userId: string;
  userStatus: string;
  memberships: ResolvedMembership[];
}

/**
 * Resolve o `sub` do token para o usuário e seus vínculos ATIVOS, antes de existir contexto de
 * órgão. Usa a função SECURITY DEFINER do banco, que só devolve vínculos do próprio `sub`.
 */
@Injectable()
export class IdentityService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Ativa os convites pendentes da pessoa (vínculos `invited`). Sem `sub` ligado, liga pelo
   * e-mail, mas só se o provedor confirmou o endereço.
   */
  async acceptInvitations(subject: string, verifiedEmail: string | null): Promise<number> {
    const { rows } = await this.pool.query<{ accepted: number }>(
      'select core.accept_invitations($1, $2) as accepted',
      [subject, verifiedEmail],
    );
    return rows[0]?.accepted ?? 0;
  }

  async resolve(subject: string): Promise<ResolvedIdentity | null> {
    const { rows } = await this.pool.query<{
      user_id: string;
      user_status: string;
      tenant_id: string | null;
      tenant_slug: string | null;
      tenant_name: string | null;
      membership_id: string | null;
      tenant_status: string | null;
    }>('select * from core.resolve_identity($1)', [subject]);

    const first = rows[0];
    if (!first) return null;

    return {
      userId: first.user_id,
      userStatus: first.user_status,
      memberships: rows
        .filter((r) => r.tenant_id && r.membership_id)
        .map((r) => ({
          membershipId: r.membership_id as string,
          tenantId: r.tenant_id as string,
          tenantSlug: r.tenant_slug as string,
          tenantName: r.tenant_name as string,
          tenantStatus: r.tenant_status as string,
        })),
    };
  }
}
