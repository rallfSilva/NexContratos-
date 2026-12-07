import { Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import {
  aiExchangeRateInputSchema,
  aiPlatformBlockSchema,
  aiPriceInputSchema,
} from '@nexmind/contracts';
import { createAiProviders } from '@nexmind/shared/ai';
import type { Request } from 'express';
import { z } from 'zod';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseInput } from '../../common/validation/zod';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PlatformAuditService } from './platform-audit.service';
import { PlatformDb } from './platform-db.service';

const idSchema = z.uuid();

/**
 * Painel NexMind: provedores configurados (sem chave), preços e câmbio, consumo de cada cliente
 * (sem conteúdo) e bloqueio de emergência. A configuração de cada órgão é dele: a plataforma
 * não a altera (gatilho `core.ai_settings_guard`).
 */
@Platform()
@PlatformPermission('platform:usage:read')
@Controller({ path: 'platform/ai', version: '1' })
export class PlatformAiController {
  constructor(
    private readonly db: PlatformDb,
    private readonly audit: PlatformAuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  async overview() {
    const providers = createAiProviders(this.env);
    const tenants = await this.db.query<{
      tenant_id: string;
      tenant_name: string;
      module_enabled: boolean;
      features: string[] | null;
      monthly_budget_brl: string | null;
      terms_version: string | null;
      terms_accepted_at: Date | null;
      platform_blocked_at: Date | null;
      platform_blocked_reason: string | null;
      spent: string;
      requests: number;
      errors: number;
      price_missing: number;
    }>(`
      select t.id as tenant_id, t.name as tenant_name,
        exists (select 1 from core.tenant_modules tm
          join core.product_modules pm on pm.id = tm.product_module_id
          where tm.tenant_id = t.id and pm.code = 'contracts.ai' and tm.enabled) as module_enabled,
        s.features, s.monthly_budget_brl, s.terms_version, s.terms_accepted_at,
        s.platform_blocked_at, s.platform_blocked_reason,
        coalesce(u.spent, 0) as spent, coalesce(u.requests, 0)::int as requests,
        coalesce(u.errors, 0)::int as errors, coalesce(u.missing, 0)::int as price_missing
      from core.tenants t
      left join core.ai_tenant_settings s on s.tenant_id = t.id
      left join lateral (
        select sum(r.cost_brl) as spent, count(*) filter (where r.status = 'ok') as requests,
          count(*) filter (where r.status = 'erro') as errors,
          count(*) filter (where r.price_missing) as missing
        from core.ai_requests r
        where r.tenant_id = t.id
          and r.created_at >= date_trunc('month', now() at time zone 'America/Sao_Paulo')
            at time zone 'America/Sao_Paulo') u on true
      order by t.name`);
    return {
      providers: {
        text: providers.text
          ? {
              name: providers.text.name,
              models: {
                rapido: providers.text.modelFor('rapido'),
                padrao: providers.text.modelFor('padrao'),
                completo: providers.text.modelFor('completo'),
              },
            }
          : null,
        embedding: providers.embedding
          ? {
              name: providers.embedding.name,
              model: providers.embedding.model,
              dimensions: providers.embedding.dimensions,
            }
          : null,
      },
      tenants: tenants.map((r) => ({
        tenantId: r.tenant_id,
        tenantName: r.tenant_name,
        moduleEnabled: r.module_enabled,
        features: r.features ?? [],
        monthlyBudgetBrl: r.monthly_budget_brl === null ? 0 : Number(r.monthly_budget_brl),
        termsVersion: r.terms_version,
        termsAcceptedAt: r.terms_accepted_at?.toISOString() ?? null,
        blockedAt: r.platform_blocked_at?.toISOString() ?? null,
        blockedReason: r.platform_blocked_reason,
        spentBrl: Number(r.spent),
        requests: r.requests,
        errors: r.errors,
        priceMissing: r.price_missing,
      })),
    };
  }

  /** Suspende o NexMind AI de um cliente (emergência); o motivo fica registrado. */
  @Post(':tenantId/block')
  @PlatformPermission('platform:ai:manage')
  async block(@Req() req: Request, @Param('tenantId') rawId: string, @Body() raw: unknown) {
    const tenantId = parseInput(idSchema, rawId);
    const body = parseBody(aiPlatformBlockSchema, raw);
    await this.db.transaction(async (tx) => {
      await tx.query(
        `insert into core.ai_tenant_settings (tenant_id, platform_blocked_at, platform_blocked_reason)
         values ($1, now(), $2)
         on conflict (tenant_id) do update set platform_blocked_at = excluded.platform_blocked_at,
           platform_blocked_reason = excluded.platform_blocked_reason`,
        [tenantId, `${body.reason} (${req.platformUser!.email})`],
      );
      await this.audit.record(tx, req, {
        tenantId,
        action: 'platform.ai.block',
        entityType: 'ai_tenant_settings',
        entityId: tenantId,
        reason: body.reason,
      });
    });
    return { tenantId, blocked: true };
  }

  @Post(':tenantId/unblock')
  @PlatformPermission('platform:ai:manage')
  async unblock(@Req() req: Request, @Param('tenantId') rawId: string) {
    const tenantId = parseInput(idSchema, rawId);
    await this.db.transaction(async (tx) => {
      const rows = await tx.query<{ tenant_id: string }>(
        `update core.ai_tenant_settings set platform_blocked_at = null, platform_blocked_reason = null
         where tenant_id = $1 and platform_blocked_at is not null returning tenant_id`,
        [tenantId],
      );
      if (!rows[0]) throw new ProblemException('notFound', 'O cliente não está bloqueado.');
      await this.audit.record(tx, req, {
        tenantId,
        action: 'platform.ai.unblock',
        entityType: 'ai_tenant_settings',
        entityId: tenantId,
      });
    });
    return { tenantId, blocked: false };
  }

  @Get('prices')
  async prices() {
    const rows = await this.db.query<{
      id: string;
      provider: string;
      model: string;
      currency: string;
      input_per_mtok: string;
      output_per_mtok: string;
      cache_read_per_mtok: string;
      cache_write_per_mtok: string;
      valid_from: string;
      notes: string | null;
      created_by: string | null;
    }>(
      `select id, provider, model, currency, input_per_mtok, output_per_mtok, cache_read_per_mtok,
         cache_write_per_mtok, valid_from::text, notes, created_by
       from core.ai_model_prices order by provider, model, valid_from desc`,
    );
    const rates = await this.db.query<{
      currency: string;
      valid_from: string;
      rate_brl: string;
      created_by: string | null;
    }>(
      `select currency, valid_from::text, rate_brl, created_by from core.ai_exchange_rates
       order by currency, valid_from desc`,
    );
    return {
      prices: rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        model: r.model,
        currency: r.currency,
        inputPerMTok: Number(r.input_per_mtok),
        outputPerMTok: Number(r.output_per_mtok),
        cacheReadPerMTok: Number(r.cache_read_per_mtok),
        cacheWritePerMTok: Number(r.cache_write_per_mtok),
        validFrom: r.valid_from,
        notes: r.notes,
        createdBy: r.created_by,
      })),
      exchangeRates: rates.map((r) => ({
        currency: r.currency,
        validFrom: r.valid_from,
        rateBrl: Number(r.rate_brl),
        createdBy: r.created_by,
      })),
    };
  }

  /** Novo preço (vale a partir da data; o histórico fica). */
  @Post('prices')
  @PlatformPermission('platform:ai:manage')
  async addPrice(@Req() req: Request, @Body() raw: unknown) {
    const b = parseBody(aiPriceInputSchema, raw);
    return this.db.transaction(async (tx) => {
      const [row] = await tx.query<{ id: string }>(
        `insert into core.ai_model_prices (provider, model, currency, input_per_mtok,
         output_per_mtok, cache_read_per_mtok, cache_write_per_mtok, valid_from, notes, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [
          b.provider,
          b.model,
          b.currency,
          b.inputPerMTok,
          b.outputPerMTok,
          b.cacheReadPerMTok,
          b.cacheWritePerMTok,
          b.validFrom,
          b.notes ?? null,
          req.platformUser!.email,
        ],
      );
      await this.audit.record(tx, req, {
        action: 'platform.ai.price_added',
        entityType: 'ai_model_prices',
        entityId: row!.id,
        after: b,
      });
      return { id: row!.id };
    });
  }

  @Post('exchange-rates')
  @PlatformPermission('platform:ai:manage')
  async addRate(@Req() req: Request, @Body() raw: unknown) {
    const b = parseBody(aiExchangeRateInputSchema, raw);
    await this.db.transaction(async (tx) => {
      const rows = await tx.query(
        `insert into core.ai_exchange_rates (currency, valid_from, rate_brl, created_by)
         values ($1, $2, $3, $4)
         on conflict (currency, valid_from) do nothing returning currency`,
        [b.currency, b.validFrom, b.rateBrl, req.platformUser!.email],
      );
      if (rows[0]) {
        await this.audit.record(tx, req, {
          action: 'platform.ai.exchange_rate_added',
          entityType: 'ai_exchange_rates',
          entityId: `${b.currency}:${b.validFrom}`,
          after: b,
        });
      }
    });
    return { currency: b.currency, validFrom: b.validFrom };
  }
}
