import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type NotificationPreferences,
  notificationPreferencesUpdateSchema,
  type PortalNotification,
  type PortalNotificationCategory,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { z } from 'zod';
import { Portal } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { PORTAL_PREFERENCE_CATEGORIES, PortalNotifier } from './portal-notify';

const listQuery = z.object({
  status: z.enum(['all', 'unread']).default('all'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

interface Row extends Record<string, unknown> {
  id: string;
  category: PortalNotificationCategory;
  title: string;
  href: string;
  contract_id: string | null;
  read_at: Date | null;
  created_at: Date;
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const toNotification = (r: Row): PortalNotification => ({
  id: r.id,
  category: r.category,
  title: r.title,
  href: r.href,
  contractId: r.contract_id,
  readAt: iso(r.read_at),
  createdAt: iso(r.created_at)!,
});

/**
 * Avisos e preferências de e-mail da pessoa externa (fase 13, entrega 6). Cada conta vê só os
 * próprios avisos; aviso de contrato cujo acesso acabou continua na lista, sem abrir o contrato.
 */
@ApiTags('Portal do Contratado')
@Controller({ path: 'portal', version: '1' })
export class PortalNotificationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly notifier: PortalNotifier,
  ) {}

  @Get('notifications')
  @Portal()
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: PortalNotification[]; unread: number }> {
    const q = parseQuery(listQuery, raw);
    const accountId = account(tenant);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        select id, category, title, href, contract_id, read_at, created_at
        from contracts.portal_notifications
        where account_id = ${accountId}
          ${q.status === 'unread' ? sql`and read_at is null` : sql``}
        order by created_at desc, id desc
        limit ${q.limit}`);
      return { items: rows.map(toNotification), unread: await unread(tx, accountId) };
    });
  }

  @Get('notifications/unread-count')
  @Portal()
  unreadCount(@CurrentTenant() tenant: TenantRequestContext): Promise<{ unread: number }> {
    const accountId = account(tenant);
    return this.tenantDb.run(tenant, async (tx) => ({ unread: await unread(tx, accountId) }));
  }

  @Post('notifications/:id/read')
  @Portal()
  @HttpCode(200)
  markRead(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalNotification> {
    const accountId = account(tenant);
    return this.tenantDb.run(tenant, async (tx) => {
      await tx.execute(sql`
        update contracts.portal_notifications set read_at = now()
        where id = ${id} and account_id = ${accountId} and read_at is null`);
      const { rows } = await tx.execute<Row>(sql`
        select id, category, title, href, contract_id, read_at, created_at
        from contracts.portal_notifications where id = ${id} and account_id = ${accountId}`);
      if (!rows[0]) throw new ProblemException('notFound', 'Aviso não encontrado.');
      return toNotification(rows[0]);
    });
  }

  @Post('notifications/read-all')
  @Portal()
  @HttpCode(200)
  markAllRead(@CurrentTenant() tenant: TenantRequestContext): Promise<{ updated: number }> {
    const accountId = account(tenant);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ n: number }>(sql`
        with u as (
          update contracts.portal_notifications set read_at = now()
          where account_id = ${accountId} and read_at is null returning 1
        ) select count(*)::int as n from u`);
      return { updated: rows[0]?.n ?? 0 };
    });
  }

  @Get('notification-preferences')
  @Portal()
  preferences(@CurrentTenant() tenant: TenantRequestContext): Promise<NotificationPreferences> {
    const accountId = account(tenant);
    return this.tenantDb.run(tenant, (tx) => this.read(tx, accountId));
  }

  @Put('notification-preferences')
  @Portal()
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<NotificationPreferences> {
    const body = parseBody(notificationPreferencesUpdateSchema, raw);
    const known = new Set(PORTAL_PREFERENCE_CATEGORIES.map(([c]) => c));
    body.items.forEach((i, n) => {
      if (!known.has(i.category)) fieldError(`items.${n}.category`, 'categoria desconhecida');
    });
    const accountId = account(tenant);
    return this.tenantDb.run(tenant, async (tx) => {
      for (const i of body.items) {
        await tx.execute(sql`
          insert into core.notification_preferences (tenant_id, portal_account_id, category, email)
          values (${tenant.tenantId}, ${accountId}, ${i.category}, ${i.email})
          on conflict (tenant_id, portal_account_id, category) where portal_account_id is not null
          do update set email = excluded.email, updated_at = now()`);
      }
      return this.read(tx, accountId);
    });
  }

  private async read(tx: Transaction, accountId: string): Promise<NotificationPreferences> {
    const { rows } = await tx.execute<{ category: string; email: boolean }>(sql`
      select category, email from core.notification_preferences
      where portal_account_id = ${accountId}`);
    const saved = new Map(rows.map((r) => [r.category, r.email]));
    return {
      emailAvailable: await this.notifier.emailAvailable(tx),
      items: PORTAL_PREFERENCE_CATEGORIES.map(([category, label]) => ({
        category,
        label,
        email: saved.get(category) ?? true,
      })),
    };
  }
}

function account(tenant: TenantRequestContext): string {
  const id = tenant.external?.accountId;
  if (!id) throw new ProblemException('forbidden');
  return id;
}

async function unread(tx: Transaction, accountId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from contracts.portal_notifications
    where account_id = ${accountId} and read_at is null`);
  return rows[0]?.n ?? 0;
}
