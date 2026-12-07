import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { platformSupportRequestSchema } from '@nexmind/contracts';
import type { Request } from 'express';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody } from '../../common/validation/zod';
import { PlatformAuditService } from './platform-audit.service';
import { PlatformDb } from './platform-db.service';

// `execute` devolve datas como texto; normaliza para ISO.
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/**
 * Acesso excepcional de suporte, do lado da NexMind (fase 14, entrega 5). O suporte pede, com
 * motivo e duração (até 4 h); quem aprova é o administrador do órgão, no app do órgão. Aprovado,
 * o acesso é feito pelo NexContratos, só leitura, com o contexto RLS do órgão.
 */
@Platform()
@Controller({ path: 'platform/support-access', version: '1' })
export class PlatformSupportController {
  constructor(
    private readonly db: PlatformDb,
    private readonly audit: PlatformAuditService,
  ) {}

  @Get()
  @PlatformPermission('platform:support:request')
  async list(@Req() req: Request) {
    const all = req.platformUser!.role === 'platform_superadmin';
    const rows = await this.db.query<{
      id: string;
      tenant_id: string;
      tenant_name: string;
      tenant_slug: string;
      requester: string;
      status: string;
      reason: string;
      duration_minutes: number;
      decided_at: Date | null;
      decision_note: string | null;
      starts_at: Date;
      expires_at: Date;
      revoked_at: Date | null;
      revoked_by_kind: string | null;
      created_at: Date;
    }>(
      `select g.id, g.tenant_id, t.name as tenant_name, t.slug as tenant_slug,
              u.full_name as requester, g.status, g.reason, g.duration_minutes, g.decided_at,
              g.decision_note, g.starts_at, g.expires_at, g.revoked_at, g.revoked_by_kind,
              g.created_at
       from core.support_access_grants g
       join core.tenants t on t.id = g.tenant_id
       join core.platform_users u on u.id = g.platform_user_id
       where $1 or g.platform_user_id = $2
       order by g.created_at desc limit 200`,
      [all, req.platformUser!.id],
    );
    const now = Date.now();
    return {
      items: rows.map((r) => ({
        id: r.id,
        tenant: { id: r.tenant_id, name: r.tenant_name, slug: r.tenant_slug },
        requester: r.requester,
        status:
          ['pending', 'approved'].includes(r.status) && new Date(r.expires_at).getTime() <= now
            ? 'expired'
            : r.status,
        reason: r.reason,
        durationMinutes: r.duration_minutes,
        decidedAt: iso(r.decided_at),
        decisionNote: r.decision_note,
        expiresAt: r.decided_at ? iso(r.expires_at) : null,
        revokedAt: iso(r.revoked_at),
        revokedBy: r.revoked_by_kind,
        requestedAt: iso(r.created_at),
      })),
    };
  }

  /** Pede acesso: o pedido vale 24 h para ser decidido; a janela de uso começa na aprovação. */
  @Post()
  @PlatformPermission('platform:support:request')
  async request(@Req() req: Request, @Body() raw: unknown) {
    const body = parseBody(platformSupportRequestSchema, raw);
    return this.db.transaction(async (tx) => {
      const [tenant] = await tx.query<{ status: string }>(
        'select status from core.tenants where id = $1',
        [body.tenantId],
      );
      if (!tenant) throw new ProblemException('notFound');
      if (tenant.status === 'terminated') {
        throw new ProblemException('invalidState', 'O cliente está encerrado.');
      }
      const [open] = await tx.query(
        `select 1 from core.support_access_grants
         where tenant_id = $1 and platform_user_id = $2 and status in ('pending', 'approved')
           and expires_at > now()`,
        [body.tenantId, req.platformUser!.id],
      );
      if (open) {
        throw new ProblemException(
          'conflict',
          'Você já tem um pedido ou acesso em vigor neste órgão.',
        );
      }
      const [row] = await tx.query<{ id: string }>(
        `insert into core.support_access_grants (tenant_id, platform_user_id, reason, status,
           duration_minutes, starts_at, expires_at)
         values ($1, $2, $3, 'pending', $4, now(), now() + interval '24 hours')
         returning id`,
        [body.tenantId, req.platformUser!.id, body.reason, body.durationMinutes],
      );
      const [notified] = await tx.query<{ n: number }>(
        'select core.notify_support_request($1) as n',
        [row!.id],
      );
      await this.audit.record(tx, req, {
        tenantId: body.tenantId,
        action: 'platform.support_access.requested',
        entityType: 'support_access',
        entityId: row!.id,
        after: { durationMinutes: body.durationMinutes },
        reason: body.reason,
      });
      return { id: row!.id, status: 'pending', notifiedAdmins: notified?.n ?? 0 };
    });
  }

  /** O próprio suporte encerra o pedido ou o acesso antes do prazo. */
  @Post(':id/revoke')
  @PlatformPermission('platform:support:request')
  async revoke(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.transaction(async (tx) => {
      const [g] = await tx.query<{
        tenant_id: string;
        platform_user_id: string;
        status: string;
        expires_at: Date;
      }>(
        `select tenant_id, platform_user_id, status, expires_at from core.support_access_grants
         where id = $1 for update`,
        [id],
      );
      if (!g) throw new ProblemException('notFound');
      if (
        g.platform_user_id !== req.platformUser!.id &&
        req.platformUser!.role !== 'platform_superadmin'
      ) {
        throw new ProblemException('forbidden', 'Só quem pediu (ou um superadmin) pode encerrar.');
      }
      if (
        !['pending', 'approved'].includes(g.status) ||
        new Date(g.expires_at).getTime() <= Date.now()
      ) {
        throw new ProblemException('invalidState', 'Este acesso já não está em vigor.');
      }
      await tx.query(
        `update core.support_access_grants
         set status = 'revoked', revoked_at = now(), revoked_by_kind = 'platform', revoked_by = $2
         where id = $1`,
        [id, req.platformUser!.id],
      );
      await this.audit.record(tx, req, {
        tenantId: g.tenant_id,
        action: 'platform.support_access.revoked',
        entityType: 'support_access',
        entityId: id,
        before: { status: g.status },
        after: { status: 'revoked' },
      });
      return { id, status: 'revoked' };
    });
  }
}
