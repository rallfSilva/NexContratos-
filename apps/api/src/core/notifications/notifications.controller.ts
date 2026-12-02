import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { sql } from '@nexmind/database';
import { z } from 'zod';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { OutboxService } from '../outbox/outbox.service';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });
const emailTestBody = z.object({
  to: z.email().max(254),
  reason: z.string().trim().min(10).max(500),
});

@Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /** Notificações do próprio usuário (nunca de outro). */
  @Get()
  @RequirePermission('core:notification:read')
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const { limit } = parseQuery(listQuery, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        type: string;
        title: string;
        body: string | null;
        read_at: Date | null;
        created_at: Date;
      }>(sql`
        select id, type, title, body, read_at, created_at from core.notifications
        where user_id = ${tenant.userId} order by created_at desc limit ${limit}
      `);
      return {
        items: rows.map((r) => ({
          id: r.id,
          type: r.type,
          title: r.title,
          body: r.body,
          readAt: r.read_at ? new Date(r.read_at).toISOString() : null,
          createdAt: new Date(r.created_at).toISOString(),
        })),
      };
    });
  }

  /** Teste da configuração de e-mail: enfileira um envio pelo outbox e worker. */
  @Post('email-test')
  @RequirePermission('core:settings:update')
  async emailTest(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(emailTestBody, raw);
    await this.tenantDb.run(tenant, async (tx) => {
      await this.outbox.publish(tx, tenant, 'core.notification.email_requested', {
        to: body.to,
        subject: `[NexMind] Teste de e-mail de ${tenant.tenantName}`,
        text: 'Este é um e-mail de teste enviado pelo NexMind. Se você o recebeu, o envio está funcionando.',
      });
      await this.audit.record(tx, tenant, {
        action: 'notification.email_test_requested',
        entityType: 'notification',
        after: { to: body.to },
        reason: body.reason,
      });
    });
    return { status: 'queued' };
  }
}
