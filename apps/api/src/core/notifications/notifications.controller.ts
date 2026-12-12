import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  NOTIFICATION_CATEGORIES,
  type NotificationPreferences,
  notificationPreferencesUpdateSchema,
  notificationListQuerySchema,
  safeInternalHref,
  type Notification,
  type NotificationList,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { fieldError } from '../../common/problem/db-errors';
import { z } from 'zod';
import { RequirePermission, AllowWhenReadOnly } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseInput, parseQuery } from '../../common/validation/zod';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { OutboxService } from '../outbox/outbox.service';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

const idSchema = z.uuid();

type Row = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  payload: Record<string, unknown> | null;
  read_at: Date | null;
  created_at: Date;
};

function toNotification(r: Row): Notification {
  return {
    id: r.id,
    type: r.type,
    category: r.type.split('.')[0] ?? r.type,
    title: r.title,
    body: r.body,
    href: safeInternalHref(r.payload?.href),
    readAt: r.read_at ? new Date(r.read_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}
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
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Preferências de e-mail do próprio usuário por categoria (fase 13, entrega 6). Sem escolha
   * gravada, o e-mail vale; a chave do órgão desligada vence a preferência.
   */
  @Get('preferences')
  @RequirePermission('core:notification:read')
  preferences(@CurrentTenant() tenant: TenantRequestContext): Promise<NotificationPreferences> {
    return this.tenantDb.run(tenant, (tx) => this.readPreferences(tx, tenant));
  }

  @Put('preferences')
  @RequirePermission('core:notification:read')
  updatePreferences(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<NotificationPreferences> {
    const body = parseBody(notificationPreferencesUpdateSchema, raw);
    body.items.forEach((i, n) => {
      if (!(i.category in NOTIFICATION_CATEGORIES)) {
        fieldError(`items.${n}.category`, 'categoria desconhecida');
      }
    });
    return this.tenantDb.run(tenant, async (tx) => {
      for (const i of body.items) {
        await tx.execute(sql`
          insert into core.notification_preferences (tenant_id, user_id, category, email)
          values (${tenant.tenantId}, ${tenant.userId}, ${i.category}, ${i.email})
          on conflict (tenant_id, user_id, category) where user_id is not null
          do update set email = excluded.email, updated_at = now()`);
      }
      return this.readPreferences(tx, tenant);
    });
  }

  private async readPreferences(
    tx: Transaction,
    tenant: TenantRequestContext,
  ): Promise<NotificationPreferences> {
    const { rows } = await tx.execute<{ category: string; email: boolean }>(sql`
      select category, email from core.notification_preferences where user_id = ${tenant.userId}`);
    const { rows: key } = await tx.execute<{ off: boolean }>(sql`
      select exists (select 1 from core.tenant_settings
        where key = 'contratos.alertas.email' and value = 'false'::jsonb) as off`);
    const saved = new Map(rows.map((r) => [r.category, r.email]));
    return {
      // Os alertas diários saem pelo worker; os avisos do portal dependem também do ambiente.
      emailAvailable: !key[0]?.off,
      items: Object.entries(NOTIFICATION_CATEGORIES).map(([category, label]) => ({
        category,
        label,
        email: saved.get(category) ?? true,
      })),
    };
  }

  /**
   * Notificações do próprio usuário (nunca de outro), da mais recente para a mais antiga.
   * Filtros por situação e categoria; paginação por cursor (`before`).
   */
  @Get()
  @RequirePermission('core:notification:read')
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<NotificationList> {
    const q = parseQuery(notificationListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        select id, type, title, body, payload, read_at, created_at from core.notifications
        where user_id = ${tenant.userId}
          and channel = 'in_app'
          ${q.status === 'unread' ? sql`and read_at is null` : sql``}
          ${q.status === 'read' ? sql`and read_at is not null` : sql``}
          ${q.category ? sql`and split_part(type, '.', 1) = ${q.category}` : sql``}
          ${q.before ? sql`and created_at < ${q.before}::timestamptz` : sql``}
        order by created_at desc, id desc
        limit ${q.limit + 1}
      `);
      const page = rows.slice(0, q.limit).map(toNotification);
      const last = page.at(-1);
      return { items: page, nextCursor: rows.length > q.limit && last ? last.createdAt : null };
    });
  }

  /** Contador para o sino do cabeçalho. */
  @Get('unread-count')
  @RequirePermission('core:notification:read')
  unreadCount(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from core.notifications
        where user_id = ${tenant.userId} and channel = 'in_app' and read_at is null
      `);
      return { unread: rows[0]?.n ?? 0 };
    });
  }

  /** Marca uma notificação do próprio usuário como lida (idempotente). */
  @Patch(':id/read')
  @AllowWhenReadOnly()
  @RequirePermission('core:notification:read')
  markRead(@CurrentTenant() tenant: TenantRequestContext, @Param('id') rawId: string) {
    const id = parseInput(idSchema, rawId);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        update core.notifications set read_at = coalesce(read_at, now())
        where id = ${id} and user_id = ${tenant.userId}
        returning id, type, title, body, payload, read_at, created_at
      `);
      const row = rows[0];
      if (!row) throw new ProblemException('notFound');
      return toNotification(row);
    });
  }

  /** Marca todas as notificações não lidas do próprio usuário como lidas. */
  @Post('read-all')
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequirePermission('core:notification:read')
  markAllRead(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ n: number }>(sql`
        with u as (
          update core.notifications set read_at = now()
          where user_id = ${tenant.userId} and read_at is null
          returning 1
        ) select count(*)::int as n from u
      `);
      return { updated: rows[0]?.n ?? 0 };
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
        // o worker confirma o resultado na central de notificações de quem pediu
        confirm: true,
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
