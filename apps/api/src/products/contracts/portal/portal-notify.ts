import { Inject, Injectable } from '@nestjs/common';
import {
  NOTIFICATION_CATEGORIES,
  PORTAL_NOTIFICATION_CATEGORY_LABELS,
  type PortalNotificationCategory,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { ENV } from '../../../config/config.module';
import type { Env } from '../../../config/env';
import type { TenantRequestContext } from '../../../core/auth/auth.types';

/** Chave do órgão que liga ou desliga os e-mails de aviso (a mesma dos alertas diários). */
const EMAIL_KEY = 'contratos.alertas.email';

const base = (url: string) => url.replace(/\/+$/, '');

export interface PortalNotice {
  contractId: string;
  category: PortalNotificationCategory;
  /** Só o aviso ("Nova solicitação SOL-3 no contrato 12/2026"), nunca o conteúdo. */
  title: string;
  href: string;
  /** Mesmo fato, mesma chave: a conta não recebe o aviso duas vezes. */
  key: string;
  /** Contas certas (concessão e revogação); sem isso, quem tem acesso em vigor ao contrato. */
  accountIds?: string[];
}

/**
 * Avisos do portal (fase 13, entrega 6): para a contratada (`portal_notifications`) e para
 * gestor e fiscais designados (`core.notifications`). O e-mail sai pela outbox só se o ambiente
 * tiver e-mail ligado, o órgão não tiver desligado e a pessoa não tiver recusado a categoria.
 */
@Injectable()
export class PortalNotifier {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** O ambiente tem e-mail de aviso configurado (independe do órgão). */
  get emailConfigured(): boolean {
    return this.env.PORTAL_EMAIL_ENABLED;
  }

  /** O e-mail pode sair neste órgão: ambiente configurado e chave do órgão não desligada. */
  async emailAvailable(tx: Transaction): Promise<boolean> {
    if (!this.env.PORTAL_EMAIL_ENABLED) return false;
    const { rows } = await tx.execute<{ off: boolean }>(sql`
      select exists (select 1 from core.tenant_settings
        where key = ${EMAIL_KEY} and value = 'false'::jsonb) as off`);
    return !rows[0]?.off;
  }

  async toContractor(tx: Transaction, tenant: TenantRequestContext, n: PortalNotice) {
    const url = this.env.PORTAL_APP_URL;
    const emailOn = Boolean(url) && (await this.emailAvailable(tx));
    const target = n.accountIds
      ? sql`a.id = any(${`{${n.accountIds.join(',')}}`}::uuid[])`
      : sql`contracts.portal_can_access(a.id, ${n.contractId}::uuid)`;
    const { rows } = await tx.execute<{ email: string }>(sql`
      with ins as (
        insert into contracts.portal_notifications
          (tenant_id, account_id, contract_id, category, title, href, dedupe_key, emailed)
        select ${tenant.tenantId}::uuid, a.id, ${n.contractId}::uuid, ${n.category},
          ${n.title.slice(0, 200)}, ${n.href}, ${n.key},
          ${emailOn} and not exists (
            select 1 from core.notification_preferences p
            where p.portal_account_id = a.id and p.category = ${n.category} and not p.email)
        from contracts.portal_accounts a
        where a.status = 'active' and ${target}
        on conflict (tenant_id, account_id, dedupe_key) do nothing
        returning account_id, emailed
      )
      select a.email from ins join contracts.portal_accounts a on a.id = ins.account_id
      where ins.emailed`);
    for (const r of rows) {
      await this.email(
        tx,
        tenant,
        r.email,
        n.title,
        `${base(url!)}${n.href}`,
        'Portal do Contratado',
      );
    }
    return rows.length;
  }

  /** Aviso para gestor e fiscais com designação vigente no contrato. */
  async toTeam(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    title: string,
    href: string,
  ): Promise<void> {
    const url = this.env.CONTRACTS_APP_URL;
    const emailOn = Boolean(url) && (await this.emailAvailable(tx));
    const { rows } = await tx.execute<{ email: string; wants: boolean }>(sql`
      with team as (
        select distinct m.user_id from contracts.contract_designations d
        join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
        where d.contract_id = ${contractId} and d.revoked_at is null
          and d.starts_on <= current_date and (d.ends_on is null or d.ends_on >= current_date)
          and m.status = 'active'
      ), ins as (
        insert into core.notifications (tenant_id, user_id, type, title, payload, channel)
        select ${tenant.tenantId}::uuid, team.user_id, 'contratos.portal_contratada',
          ${title.slice(0, 200)}, ${JSON.stringify({ href })}::jsonb, 'in_app'
        from team
        returning user_id
      )
      select u.email, not exists (
          select 1 from core.notification_preferences p
          where p.user_id = ins.user_id and p.category = 'contratos' and not p.email) as wants
      from ins join core.users u on u.id = ins.user_id`);
    if (!emailOn) return;
    for (const r of rows.filter((x) => x.wants)) {
      await this.email(tx, tenant, r.email, title, `${base(url!)}${href}`, 'NexContratos');
    }
  }

  private async email(
    tx: Transaction,
    tenant: TenantRequestContext,
    to: string,
    title: string,
    link: string,
    app: string,
  ) {
    await tx.execute(sql`
      insert into core.outbox_events (tenant_id, event_type, payload, correlation_id)
      values (${tenant.tenantId}, 'core.notification.email_requested', ${JSON.stringify({
        to,
        subject: title.slice(0, 200),
        text: `${title}\n\nAcesse o ${app} para ver os detalhes: ${link}\n\nEste e-mail é só um aviso. O conteúdo fica no sistema.`,
      })}::jsonb, ${tenant.correlationId ?? null})`);
  }
}

/** Categorias de preferência por público. */
export const PORTAL_PREFERENCE_CATEGORIES = Object.entries(PORTAL_NOTIFICATION_CATEGORY_LABELS);
export const INTERNAL_PREFERENCE_CATEGORIES = Object.entries(NOTIFICATION_CATEGORIES);
