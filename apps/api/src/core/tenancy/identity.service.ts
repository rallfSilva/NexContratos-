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

  /**
   * Registra cada pedido feito no acesso de suporte (`access_logs.event = 'support_access'`).
   * Diferente dos outros logs de acesso, a falha aqui NEGA o pedido: acesso de suporte sem
   * registro não acontece.
   */
  async logSupportAccess(entry: {
    tenantId: string;
    platformUserId: string;
    ip: string | undefined;
    userAgent: string | undefined;
    correlationId: string | undefined;
  }): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [entry.tenantId]);
      await client.query(
        `insert into core.access_logs (tenant_id, user_id, event, ip, user_agent, correlation_id)
         values ($1, $2, 'support_access', $3::inet, $4, $5)`,
        [
          entry.tenantId,
          entry.platformUserId,
          entry.ip ?? null,
          entry.userAgent?.slice(0, 500) ?? null,
          entry.correlationId ?? null,
        ],
      );
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Acessos de suporte aprovados e em vigor do membro da equipe NexMind (fase 14). */
  async resolveSupport(subject: string, tenantSlug: string | null): Promise<SupportAccess[]> {
    const { rows } = await this.pool.query<{
      grant_id: string;
      tenant_id: string;
      tenant_slug: string;
      tenant_name: string;
      tenant_status: string;
      platform_user_id: string;
      full_name: string;
      email: string;
      expires_at: Date;
    }>('select * from core.resolve_support_access($1, $2)', [subject, tenantSlug]);
    return rows.map((r) => ({
      grantId: r.grant_id,
      tenantId: r.tenant_id,
      tenantSlug: r.tenant_slug,
      tenantName: r.tenant_name,
      tenantStatus: r.tenant_status,
      platformUserId: r.platform_user_id,
      fullName: r.full_name,
      email: r.email,
      expiresAt: new Date(r.expires_at).toISOString(),
    }));
  }
}

export interface SupportAccess {
  grantId: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  tenantStatus: string;
  platformUserId: string;
  fullName: string;
  email: string;
  expiresAt: string;
}
