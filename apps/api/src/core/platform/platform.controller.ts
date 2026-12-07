import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseInput } from '../../common/validation/zod';
import { PlatformDb } from './platform-db.service';

const idSchema = z.uuid();

/**
 * Painel NexMind (somente leitura nesta fase): clientes, assinaturas, módulos e limites.
 * Alterações de plano, suspensão e acesso de suporte exigem trilha própria e entram depois.
 */
@Platform()
@PlatformPermission('platform:tenants:read')
@Controller({ path: 'platform', version: '1' })
export class PlatformController {
  constructor(private readonly db: PlatformDb) {}

  @Get('me')
  @PlatformPermission()
  me(@Req() req: Request) {
    return req.platformUser;
  }

  @Get('summary')
  async summary() {
    const [tenants, subscriptions] = await Promise.all([
      this.db.query<{ status: string; n: number }>(
        'select status, count(*)::int as n from core.tenants group by status',
      ),
      this.db.query<{ status: string; n: number }>(
        'select status, count(*)::int as n from core.subscriptions group by status',
      ),
    ]);
    return {
      tenantsByStatus: Object.fromEntries(tenants.map((r) => [r.status, r.n])),
      subscriptionsByStatus: Object.fromEntries(subscriptions.map((r) => [r.status, r.n])),
      totalTenants: tenants.reduce((sum, r) => sum + r.n, 0),
    };
  }

  @Get('tenants')
  async tenants() {
    const rows = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      sphere: string;
      status: string;
      plan_code: string | null;
      plan_name: string | null;
      sub_status: string | null;
      ends_on: string | null;
      modules: number;
    }>(`
      select t.id, t.slug, t.name, t.sphere, t.status,
             p.code as plan_code, p.name as plan_name, s.status as sub_status, s.ends_on::text,
             (select count(*)::int from core.tenant_modules m
               where m.tenant_id = t.id and m.enabled
                 and (m.valid_until is null or m.valid_until >= current_date)) as modules
      from core.tenants t
      left join lateral (
        select * from core.subscriptions s where s.tenant_id = t.id
        order by s.starts_on desc limit 1
      ) s on true
      left join core.plans p on p.id = s.plan_id
      order by t.name
    `);
    return {
      items: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        sphere: r.sphere,
        status: r.status,
        plan: r.plan_code ? { code: r.plan_code, name: r.plan_name } : null,
        subscriptionStatus: r.sub_status,
        subscriptionEndsOn: r.ends_on,
        activeModules: r.modules,
      })),
    };
  }

  @Get('tenants/:id')
  async tenant(@Param('id') rawId: string) {
    const id = parseInput(idSchema, rawId);
    const [tenant] = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      sphere: string;
      status: string;
      timezone: string;
      created_at: Date;
      billing_cnpj: string | null;
      status_reason: string | null;
      status_changed_at: Date | null;
      contact_name: string | null;
      contact_email: string | null;
      contact_phone: string | null;
      contracted_on: string | null;
      usage_started_on: string | null;
      ended_on: string | null;
      implementation_owner_id: string | null;
      implementation_owner_name: string | null;
      notes: string | null;
      bootstrapped_at: Date | null;
    }>(
      `select t.id, t.slug, t.name, t.sphere, t.status, t.timezone, t.created_at, t.billing_cnpj,
              t.status_reason, t.status_changed_at, t.contact_name, t.contact_email, t.contact_phone,
              t.contracted_on::text, t.usage_started_on::text, t.ended_on::text,
              t.implementation_owner_id, u.full_name as implementation_owner_name, t.notes,
              t.bootstrapped_at
       from core.tenants t left join core.platform_users u on u.id = t.implementation_owner_id
       where t.id = $1`,
      [id],
    );
    if (!tenant) throw new ProblemException('notFound');
    const [onboarding] = await this.db.query<{
      members_active: number;
      members_invited: number;
      admins_active: number;
      admins_invited: number;
      organizations: number;
      contracts: number;
    }>('select * from core.tenant_onboarding_status($1)', [id]);

    const [subscriptions, modules, limits, usage] = await Promise.all([
      this.db.query<{
        status: string;
        starts_on: string;
        ends_on: string | null;
        plan_code: string;
        plan_name: string;
        max_users: number | null;
        max_storage_bytes: string | null;
      }>(
        `select s.status, s.starts_on::text, s.ends_on::text, p.code as plan_code, p.name as plan_name,
                p.max_users, p.max_storage_bytes::text
         from core.subscriptions s join core.plans p on p.id = s.plan_id
         where s.tenant_id = $1 order by s.starts_on desc`,
        [id],
      ),
      this.db.query<{
        code: string;
        name: string;
        is_premium: boolean;
        source: string;
        enabled: boolean;
        valid_until: string | null;
      }>(
        `select pm.code, pm.name, pm.is_premium, tm.source, tm.enabled, tm.valid_until::text
         from core.tenant_modules tm join core.product_modules pm on pm.id = tm.product_module_id
         where tm.tenant_id = $1 order by pm.code`,
        [id],
      ),
      this.db.query<{ limit_code: string; limit_value: string }>(
        'select limit_code, limit_value::text from core.tenant_limits where tenant_id = $1 order by limit_code',
        [id],
      ),
      this.db.query<{ counter_code: string; period: string; value: string }>(
        `select distinct on (counter_code) counter_code, period::text, value::text
         from core.usage_counters where tenant_id = $1 order by counter_code, period desc`,
        [id],
      ),
    ]);

    return {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      sphere: tenant.sphere,
      status: tenant.status,
      timezone: tenant.timezone,
      createdAt: new Date(tenant.created_at).toISOString(),
      billingCnpj: tenant.billing_cnpj,
      statusReason: tenant.status_reason,
      statusChangedAt: tenant.status_changed_at?.toISOString() ?? null,
      contactName: tenant.contact_name,
      contactEmail: tenant.contact_email,
      contactPhone: tenant.contact_phone,
      contractedOn: tenant.contracted_on,
      usageStartedOn: tenant.usage_started_on,
      endedOn: tenant.ended_on,
      implementationOwner: tenant.implementation_owner_id
        ? { id: tenant.implementation_owner_id, fullName: tenant.implementation_owner_name }
        : null,
      notes: tenant.notes,
      bootstrappedAt: tenant.bootstrapped_at?.toISOString() ?? null,
      onboarding: {
        membersActive: onboarding?.members_active ?? 0,
        membersInvited: onboarding?.members_invited ?? 0,
        adminsActive: onboarding?.admins_active ?? 0,
        adminsInvited: onboarding?.admins_invited ?? 0,
        organizations: onboarding?.organizations ?? 0,
        contracts: onboarding?.contracts ?? 0,
      },
      subscriptions: subscriptions.map((s) => ({
        status: s.status,
        startsOn: s.starts_on,
        endsOn: s.ends_on,
        plan: { code: s.plan_code, name: s.plan_name },
        maxUsers: s.max_users,
        maxStorageBytes: s.max_storage_bytes === null ? null : Number(s.max_storage_bytes),
      })),
      modules: modules.map((m) => ({
        code: m.code,
        name: m.name,
        isPremium: m.is_premium,
        source: m.source,
        enabled: m.enabled,
        validUntil: m.valid_until,
      })),
      limits: limits.map((l) => ({ code: l.limit_code, value: Number(l.limit_value) })),
      usage: usage.map((u) => ({
        counter: u.counter_code,
        period: u.period,
        value: Number(u.value),
      })),
    };
  }

  @Get('plans')
  async plans() {
    const rows = await this.db.query<{
      code: string;
      name: string;
      description: string | null;
      max_users: number | null;
      max_storage_bytes: string | null;
      is_active: boolean;
      modules: string[];
      tenants: number;
    }>(`
      select p.code, p.name, p.description, p.max_users, p.max_storage_bytes::text, p.is_active,
             coalesce((select array_agg(pm.code order by pm.code)
                         from core.plan_modules x join core.product_modules pm on pm.id = x.product_module_id
                        where x.plan_id = p.id), '{}') as modules,
             (select count(distinct s.tenant_id)::int from core.subscriptions s
               where s.plan_id = p.id and s.status in ('trial', 'active')) as tenants
      from core.plans p order by p.code
    `);
    return {
      items: rows.map((r) => ({
        code: r.code,
        name: r.name,
        description: r.description,
        maxUsers: r.max_users,
        maxStorageBytes: r.max_storage_bytes === null ? null : Number(r.max_storage_bytes),
        isActive: r.is_active,
        modules: r.modules,
        tenantCount: r.tenants,
      })),
    };
  }
}
