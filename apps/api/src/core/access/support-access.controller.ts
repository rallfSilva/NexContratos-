import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { sql } from '@nexmind/database';
import { z } from 'zod';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody } from '../../common/validation/zod';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

// `execute` devolve datas como texto; normaliza para ISO.
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

const APPROVE = 'core:support_access:approve';
const noteSchema = z.object({ note: z.string().trim().max(500).optional() }).strict();

interface GrantRow extends Record<string, unknown> {
  id: string;
  status: string;
  reason: string;
  duration_minutes: number;
  starts_at: Date;
  expires_at: Date;
  decided_at: Date | null;
  decided_by_name: string | null;
  decision_note: string | null;
  revoked_at: Date | null;
  revoked_by_kind: string | null;
  requester: string;
  created_at: Date;
  accesses: number;
}

/**
 * Acesso excepcional de suporte, do lado do órgão (fase 14, entrega 5). O administrador do órgão
 * aprova ou recusa cada pedido da NexMind e pode revogar um acesso a qualquer momento. O acesso
 * aprovado é só leitura e dura o que foi pedido (até 4 horas), a contar da aprovação.
 */
@Controller({ path: 'support-access', version: '1' })
export class SupportAccessController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission(APPROVE)
  list(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<GrantRow>(sql`
        select g.id, g.status, g.reason, g.duration_minutes, g.starts_at, g.expires_at,
               g.decided_at, u.full_name as decided_by_name, g.decision_note, g.revoked_at,
               g.revoked_by_kind, core.support_requester_name(g.id) as requester, g.created_at,
               (select count(*)::int from core.access_logs a
                 where a.event = 'support_access' and a.user_id = g.platform_user_id
                   and a.occurred_at >= g.starts_at and a.occurred_at < coalesce(g.revoked_at, g.expires_at)
                   and g.status in ('approved', 'revoked') and g.decided_at is not null) as accesses
        from core.support_access_grants g
        left join core.users u on u.id = g.decided_by
        order by g.created_at desc
        limit 200`);
      const now = Date.now();
      return {
        items: rows.map((r) => ({
          id: r.id,
          status:
            r.status === 'approved' && new Date(r.expires_at).getTime() <= now
              ? 'expired'
              : r.status === 'pending' && new Date(r.expires_at).getTime() <= now
                ? 'expired'
                : r.status,
          requester: r.requester,
          reason: r.reason,
          durationMinutes: r.duration_minutes,
          startsAt: r.decided_at ? iso(r.starts_at) : null,
          expiresAt: r.decided_at ? iso(r.expires_at) : null,
          decidedAt: iso(r.decided_at),
          decidedBy: r.decided_by_name,
          decisionNote: r.decision_note,
          revokedAt: iso(r.revoked_at),
          revokedBy: r.revoked_by_kind,
          requestedAt: iso(r.created_at),
          accesses: r.accesses,
        })),
      };
    });
  }

  @Post(':id/approve')
  @RequirePermission(APPROVE)
  approve(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    return this.decide(tenant, id, 'approved', parseBody(noteSchema, raw ?? {}).note ?? null);
  }

  @Post(':id/deny')
  @RequirePermission(APPROVE)
  deny(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    return this.decide(tenant, id, 'denied', parseBody(noteSchema, raw ?? {}).note ?? null);
  }

  @Post(':id/revoke')
  @RequirePermission(APPROVE)
  revoke(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const g = await this.load(tx, id);
      if (
        !['pending', 'approved'].includes(g.status) ||
        new Date(g.expires_at).getTime() <= Date.now()
      ) {
        throw new ProblemException('invalidState', 'Este acesso já não está em vigor.');
      }
      await tx.execute(sql`
        update core.support_access_grants
        set status = 'revoked', revoked_at = now(), revoked_by_kind = 'tenant',
            revoked_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'support_access.revoked',
        entityType: 'support_access',
        entityId: id,
        before: { status: g.status },
        after: { status: 'revoked' },
      });
      return { id, status: 'revoked' };
    });
  }

  private decide(
    tenant: TenantRequestContext,
    id: string,
    status: 'approved' | 'denied',
    note: string | null,
  ) {
    return this.tenantDb.run(tenant, async (tx) => {
      const g = await this.load(tx, id);
      if (g.status !== 'pending' || new Date(g.expires_at).getTime() <= Date.now()) {
        throw new ProblemException('invalidState', 'Este pedido já foi decidido ou expirou.');
      }
      const { rows } = await tx.execute<{ starts_at: Date; expires_at: Date }>(sql`
        update core.support_access_grants
        set status = ${status}, decided_by = ${tenant.userId}, decided_at = now(),
            decision_note = ${note}
        where id = ${id}
        returning starts_at, expires_at`);
      await this.audit.record(tx, tenant, {
        action: status === 'approved' ? 'support_access.approved' : 'support_access.denied',
        entityType: 'support_access',
        entityId: id,
        before: { status: 'pending' },
        after: {
          status,
          ...(status === 'approved'
            ? { startsAt: rows[0]!.starts_at, expiresAt: rows[0]!.expires_at }
            : {}),
        },
        reason: note ?? undefined,
      });
      return {
        id,
        status,
        expiresAt: status === 'approved' ? iso(rows[0]!.expires_at) : null,
      };
    });
  }

  private async load(tx: Parameters<Parameters<TenantDb['run']>[1]>[0], id: string) {
    const { rows } = await tx.execute<{ status: string; expires_at: Date }>(sql`
      select status, expires_at from core.support_access_grants where id = ${id} for update`);
    if (!rows[0]) throw new ProblemException('notFound');
    return rows[0];
  }
}
