import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { platformPlanSchema, platformPlanUpdateSchema } from '@nexmind/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseInput } from '../../common/validation/zod';
import { PlatformAuditService } from './platform-audit.service';
import { type PlatformClient, PlatformDb } from './platform-db.service';

const codeSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

interface PlanRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  max_users: number | null;
  max_storage_bytes: number | null;
  price_cents: number | null;
  billing_period: string;
  trial_days: number;
  ai_monthly_limit_cents: number | null;
  is_active: boolean;
  modules: string[];
  tenants: number;
}

const PLAN_SELECT = `
  select p.id, p.code, p.name, p.description, p.max_users, p.max_storage_bytes::float8,
         p.price_cents::float8, p.billing_period, p.trial_days, p.ai_monthly_limit_cents::float8,
         p.is_active,
         coalesce((select array_agg(pm.code order by pm.code)
                     from core.plan_modules x join core.product_modules pm on pm.id = x.product_module_id
                    where x.plan_id = p.id), '{}') as modules,
         (select count(distinct s.tenant_id)::int from core.subscriptions s
           where s.plan_id = p.id and s.status in ('trial', 'active', 'irregular', 'suspended')) as tenants
  from core.plans p`;

/** Colunas editáveis do plano (o código não muda depois de criado). */
const COLUMNS: Record<string, string> = {
  name: 'name',
  description: 'description',
  maxUsers: 'max_users',
  maxStorageBytes: 'max_storage_bytes',
  priceCents: 'price_cents',
  billingPeriod: 'billing_period',
  trialDays: 'trial_days',
  aiMonthlyLimitCents: 'ai_monthly_limit_cents',
  isActive: 'is_active',
};

/**
 * Catálogo de planos (fase 14, entrega 2). Editar um plano NÃO altera as assinaturas existentes:
 * cada assinatura guarda o retrato dos termos, e aplicar os termos novos é uma ação explícita.
 * Preço e teto de IA só aparecem para quem tem `platform:prices:read`.
 */
@Platform()
@Controller({ path: 'platform/plans', version: '1' })
export class PlatformPlansController {
  constructor(
    private readonly db: PlatformDb,
    private readonly audit: PlatformAuditService,
  ) {}

  @Get()
  @PlatformPermission('platform:tenants:read')
  async list(@Req() req: Request) {
    const rows = await this.db.query<PlanRow>(`${PLAN_SELECT} order by p.code`);
    const prices = canSeePrices(req);
    return { items: rows.map((r) => toPlan(r, prices)), modules: await this.catalog(this.db) };
  }

  @Post()
  @PlatformPermission('platform:plans:manage')
  async create(@Req() req: Request, @Body() raw: unknown) {
    const body = parseBody(platformPlanSchema, raw);
    return this.db.transaction(async (tx) => {
      const [dupe] = await tx.query('select 1 from core.plans where code = $1', [body.code]);
      if (dupe) throw new ProblemException('conflict', 'Já existe um plano com este código.');
      const [row] = await tx.query<{ id: string }>(
        `insert into core.plans (code, name, description, max_users, max_storage_bytes, price_cents,
           billing_period, trial_days, ai_monthly_limit_cents, is_active)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [
          body.code,
          body.name,
          body.description ?? null,
          body.maxUsers ?? null,
          body.maxStorageBytes ?? null,
          body.priceCents ?? null,
          body.billingPeriod,
          body.trialDays,
          body.aiMonthlyLimitCents ?? null,
          body.isActive,
        ],
      );
      await this.setModules(tx, row!.id, body.modules);
      const { reason, ...after } = body;
      await this.audit.record(tx, req, {
        action: 'platform.plan.created',
        entityType: 'plans',
        entityId: row!.id,
        after,
        reason,
      });
      return toPlan(await this.load(tx, body.code), canSeePrices(req));
    });
  }

  @Patch(':code')
  @PlatformPermission('platform:plans:manage')
  async update(@Req() req: Request, @Param('code') rawCode: string, @Body() raw: unknown) {
    const code = parseInput(codeSchema, rawCode);
    const body = parseBody(platformPlanUpdateSchema, raw);
    return this.db.transaction(async (tx) => {
      await tx.query('select 1 from core.plans where code = $1 for update', [code]);
      const before = await this.load(tx, code);
      const sets: string[] = [];
      const values: unknown[] = [before.id];
      const changedBefore: Record<string, unknown> = {};
      const changedAfter: Record<string, unknown> = {};
      const current = toPlan(before, true) as unknown as Record<string, unknown>;
      for (const [key, column] of Object.entries(COLUMNS)) {
        const value = (body as Record<string, unknown>)[key];
        if (value === undefined || current[key] === value) continue;
        values.push(value);
        sets.push(`${column} = $${values.length}`);
        changedBefore[key] = current[key];
        changedAfter[key] = value;
      }
      if (sets.length > 0) {
        await tx.query(`update core.plans set ${sets.join(', ')} where id = $1`, values);
      }
      if (body.modules) {
        const next = [...new Set(body.modules)].sort();
        if (next.join() !== before.modules.join()) {
          await this.setModules(tx, before.id, next);
          changedBefore.modules = before.modules;
          changedAfter.modules = next;
        }
      }
      if (Object.keys(changedAfter).length > 0) {
        await this.audit.record(tx, req, {
          action: 'platform.plan.updated',
          entityType: 'plans',
          entityId: before.id,
          before: changedBefore,
          after: changedAfter,
          reason: body.reason,
        });
      }
      return toPlan(await this.load(tx, code), canSeePrices(req));
    });
  }

  private async load(tx: PlatformClient, code: string): Promise<PlanRow> {
    const [row] = await tx.query<PlanRow>(`${PLAN_SELECT} where p.code = $1`, [code]);
    if (!row) throw new ProblemException('notFound');
    return row;
  }

  private async setModules(tx: PlatformClient, planId: string, codes: string[]): Promise<void> {
    const found = await tx.query<{ id: string; code: string }>(
      'select id, code from core.product_modules where code = any($1::text[])',
      [codes],
    );
    const missing = codes.filter((c) => !found.some((f) => f.code === c));
    if (missing.length > 0) {
      throw new ProblemException('validation', 'Módulo inexistente.', {
        errors: missing.map((m) => ({ path: 'modules', message: `módulo inexistente: ${m}` })),
      });
    }
    await tx.query('delete from core.plan_modules where plan_id = $1', [planId]);
    await tx.query(
      `insert into core.plan_modules (plan_id, product_module_id)
       select $1, unnest($2::uuid[])`,
      [planId, found.map((f) => f.id)],
    );
  }

  private async catalog(db: PlatformClient) {
    const rows = await db.query<{ code: string; name: string; is_premium: boolean }>(
      'select code, name, is_premium from core.product_modules order by code',
    );
    return rows.map((r) => ({ code: r.code, name: r.name, isPremium: r.is_premium }));
  }
}

export function canSeePrices(req: Request): boolean {
  return req.platformUser?.permissions.includes('platform:prices:read') ?? false;
}

function toPlan(r: PlanRow, prices: boolean) {
  return {
    code: r.code,
    name: r.name,
    description: r.description,
    maxUsers: r.max_users,
    maxStorageBytes: r.max_storage_bytes,
    priceCents: prices ? r.price_cents : null,
    billingPeriod: r.billing_period,
    trialDays: r.trial_days,
    aiMonthlyLimitCents: prices ? r.ai_monthly_limit_cents : null,
    isActive: r.is_active,
    modules: r.modules,
    tenantCount: r.tenants,
    pricesVisible: prices,
  };
}
