import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Post, Put, Query } from '@nestjs/common';
import {
  AI_FEATURE_LABELS,
  type AiFeatureName,
  type AiSettingsView,
  type AiStatus,
  type AiTerms,
  type AiUsageSummary,
  aiSettingsUpdateSchema,
  aiTermsAcceptSchema,
  aiUsageQuerySchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import {
  AI_BLOCK_MESSAGES,
  AI_TERMS_VERSION,
  type AiFeature,
  type AiSettings,
  loadAiSettings,
} from '@nexmind/database/ai';
import {
  AnyMember,
  RequireModule,
  RequirePermission,
} from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AccessService } from '../../../core/access/access.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { sqlRunner } from '../reports/report-center.controller';
import { AiService } from './ai.service';
import { AI_TERMS } from './terms';

export const AI_USE = 'contracts:ai:use';
export const AI_ANALYZE = 'contracts:ai:analyze';
export const AI_DRAFT = 'contracts:ai:draft';
export const AI_CONFIGURE = 'contracts:ai:configure';

/** Permissão que dá acesso a cada funcionalidade. */
export const FEATURE_PERMISSION: Record<AiFeatureName, string> = {
  assistente: AI_USE,
  documentos: AI_USE,
  analise: AI_ANALYZE,
  minutas: AI_DRAFT,
  sugestoes: AI_ANALYZE,
};

const AI_PERMISSIONS = [AI_USE, AI_ANALYZE, AI_DRAFT, AI_CONFIGURE];

async function settingsView(tx: Transaction, s: AiSettings): Promise<AiSettingsView> {
  let acceptedBy: AiSettingsView['termsAcceptedBy'] = null;
  if (s.termsAcceptedBy) {
    const { rows } = await tx.execute<{ full_name: string }>(
      sql`select full_name from core.users where id = ${s.termsAcceptedBy}`,
    );
    acceptedBy = { id: s.termsAcceptedBy, name: rows[0]?.full_name ?? 'Pessoa removida' };
  }
  return {
    features: s.features,
    monthlyBudgetBrl: s.monthlyBudgetBrl,
    perUserMonthlyBrl: s.perUserMonthlyBrl,
    perUserPerMinute: s.perUserPerMinute,
    allowRestricted: s.allowRestricted,
    conversationRetentionDays: s.conversationRetentionDays,
    termsVersion: s.termsVersion,
    termsAcceptedAt: s.termsAcceptedAt,
    termsAcceptedBy: acceptedBy,
    termsCurrent: s.termsVersion === AI_TERMS_VERSION,
    platformBlocked: !!s.platformBlockedAt,
    platformBlockedReason: s.platformBlockedReason,
  };
}

/** Mês corrente no fuso do Brasil (AAAA-MM). */
function currentMonth(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .slice(0, 7);
}

/**
 * NexMind AI no órgão: situação do serviço para a pessoa, configuração (funcionalidades,
 * orçamento, limites, retenção), termo de ciência e consumo. A chave do provedor é da plataforma
 * e nunca aparece aqui.
 */
@ApiTags('NexMind AI')
@Controller({ path: 'ai', version: '1' })
export class AiSettingsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ai: AiService,
  ) {}

  /** O que a pessoa pode usar agora e, se nada, por quê. Responde mesmo fora do plano. */
  @Get('status')
  @AnyMember()
  status(@CurrentTenant() tenant: TenantRequestContext): Promise<AiStatus> {
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      if (!AI_PERMISSIONS.some((p) => perms.has(p))) {
        throw new ProblemException('permissionDenied', undefined, { permission: AI_USE });
      }
      const { rows } = await tx.execute<{ ok: boolean }>(
        sql`select core.module_enabled('contracts.ai') as ok`,
      );
      const moduleEnabled = rows[0]?.ok === true;
      const s = await loadAiSettings(sqlRunner(tx));
      const textConfigured = !!this.ai.providers.text;
      const embeddingConfigured = !!this.ai.providers.embedding;
      const termsAccepted = s.termsVersion === AI_TERMS_VERSION;
      const platformBlocked = !!s.platformBlockedAt;
      const reason = !moduleEnabled
        ? 'modulo_inativo'
        : !textConfigured
          ? 'nao_configurado'
          : platformBlocked
            ? 'bloqueado_plataforma'
            : !termsAccepted
              ? 'termo_pendente'
              : s.monthlyBudgetBrl <= 0
                ? 'sem_orcamento'
                : null;
      return {
        moduleEnabled,
        textConfigured,
        embeddingConfigured,
        termsAccepted,
        platformBlocked,
        features: (Object.keys(AI_FEATURE_LABELS) as AiFeatureName[]).map((feature) => ({
          feature,
          enabled: s.features.includes(feature as AiFeature),
          allowed: perms.has(FEATURE_PERMISSION[feature]),
        })),
        blockedReason: reason,
        blockedMessage: reason ? AI_BLOCK_MESSAGES[reason] : null,
      };
    });
  }

  @Get('terms')
  @AnyMember()
  terms(): AiTerms {
    return AI_TERMS;
  }

  @Get('settings')
  @RequireModule('contracts.ai')
  @RequirePermission(AI_CONFIGURE)
  settings(@CurrentTenant() tenant: TenantRequestContext): Promise<AiSettingsView> {
    return this.tenantDb.run(tenant, async (tx) =>
      settingsView(tx, await loadAiSettings(sqlRunner(tx))),
    );
  }

  @Put('settings')
  @RequireModule('contracts.ai')
  @RequirePermission(AI_CONFIGURE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<AiSettingsView> {
    const body = parseBody(aiSettingsUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const q = sqlRunner(tx);
      const before = await loadAiSettings(q);
      if (body.monthlyBudgetBrl !== undefined) {
        const { rows: cap } = await tx.execute<{ cents: string | null }>(
          sql`select core.effective_limit(${tenant.tenantId}, 'ai_monthly_cents')::text as cents`,
        );
        const capCents = cap[0]?.cents ?? null;
        const capBrl = capCents === null ? null : Number(capCents) / 100;
        if (capBrl !== null && body.monthlyBudgetBrl > capBrl) {
          throw new ProblemException(
            'limitReached',
            `O orçamento passa do teto contratado do NexMind AI (R$ ${capBrl.toFixed(2).replace('.', ',')} por mês).`,
            { limit: 'ai_monthly_cents', max: capBrl * 100 },
          );
        }
      }
      const next = {
        features: body.features ? [...new Set(body.features)] : before.features,
        monthlyBudgetBrl: body.monthlyBudgetBrl ?? before.monthlyBudgetBrl,
        perUserMonthlyBrl:
          body.perUserMonthlyBrl === undefined ? before.perUserMonthlyBrl : body.perUserMonthlyBrl,
        perUserPerMinute: body.perUserPerMinute ?? before.perUserPerMinute,
        allowRestricted: body.allowRestricted ?? before.allowRestricted,
        conversationRetentionDays:
          body.conversationRetentionDays ?? before.conversationRetentionDays,
      };
      await tx.execute(sql`
        insert into core.ai_tenant_settings (tenant_id, features, monthly_budget_brl,
          per_user_monthly_brl, per_user_per_minute, allow_restricted,
          conversation_retention_days, created_by, updated_by)
        values (core.current_tenant_id(),
          string_to_array(${next.features.join(',')}, ',')::text[],
          ${next.monthlyBudgetBrl}, ${next.perUserMonthlyBrl}, ${next.perUserPerMinute},
          ${next.allowRestricted}, ${next.conversationRetentionDays}, ${tenant.userId},
          ${tenant.userId})
        on conflict (tenant_id) do update set
          features = excluded.features, monthly_budget_brl = excluded.monthly_budget_brl,
          per_user_monthly_brl = excluded.per_user_monthly_brl,
          per_user_per_minute = excluded.per_user_per_minute,
          allow_restricted = excluded.allow_restricted,
          conversation_retention_days = excluded.conversation_retention_days,
          updated_by = excluded.updated_by`);
      await this.audit.record(tx, tenant, {
        action: 'ai.settings.updated',
        entityType: 'ai_settings',
        entityId: undefined,
        before: { ...before },
        after: { ...next },
      });
      return settingsView(tx, await loadAiSettings(q));
    });
  }

  /** Aceite do termo vigente pela administração do órgão (registrado e auditado). */
  @Post('settings/accept-terms')
  @RequireModule('contracts.ai')
  @RequirePermission(AI_CONFIGURE)
  acceptTerms(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<AiSettingsView> {
    const body = parseBody(aiTermsAcceptSchema, raw);
    if (body.version !== AI_TERMS_VERSION) {
      throw new ProblemException(
        'invalidState',
        'O termo mudou desde que a tela foi aberta. Leia a versão atual e aceite de novo.',
      );
    }
    return this.tenantDb.run(tenant, async (tx) => {
      await tx.execute(sql`
        insert into core.ai_tenant_settings (tenant_id, terms_version, terms_accepted_at,
          terms_accepted_by, created_by, updated_by)
        values (core.current_tenant_id(), ${AI_TERMS_VERSION}, now(), ${tenant.userId},
          ${tenant.userId}, ${tenant.userId})
        on conflict (tenant_id) do update set terms_version = excluded.terms_version,
          terms_accepted_at = excluded.terms_accepted_at,
          terms_accepted_by = excluded.terms_accepted_by, updated_by = excluded.updated_by`);
      await this.audit.record(tx, tenant, {
        action: 'ai.terms.accepted',
        entityType: 'ai_settings',
        entityId: undefined,
        after: { version: AI_TERMS_VERSION },
      });
      return settingsView(tx, await loadAiSettings(sqlRunner(tx)));
    });
  }

  /** Consumo do mês: total, por funcionalidade, pessoa e modelo, e as últimas chamadas. */
  @Get('usage')
  @RequireModule('contracts.ai')
  @RequirePermission(AI_CONFIGURE)
  usage(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<AiUsageSummary> {
    const query = parseQuery(aiUsageQuerySchema, raw);
    const month = query.month ?? currentMonth();
    const from = `${month}-01`;
    return this.tenantDb.run(tenant, async (tx) => {
      const s = await loadAiSettings(sqlRunner(tx));
      const period = sql`r.created_at >= (${from}::date)::timestamp at time zone 'America/Sao_Paulo'
        and r.created_at < ((${from}::date + interval '1 month'))::timestamp at time zone 'America/Sao_Paulo'`;
      const { rows: totals } = await tx.execute<{
        spent: string;
        requests: number;
        errors: number;
        blocked: number;
        missing: number;
      }>(sql`select coalesce(sum(r.cost_brl), 0) as spent,
          (count(*) filter (where r.status = 'ok'))::int as requests,
          (count(*) filter (where r.status = 'erro'))::int as errors,
          (count(*) filter (where r.status = 'bloqueado'))::int as blocked,
          (count(*) filter (where r.price_missing))::int as missing
        from core.ai_requests r where ${period}`);
      const { rows: byFeature } = await tx.execute<{
        feature: AiFeatureName;
        requests: number;
        cost: string;
      }>(sql`select r.feature, count(*)::int as requests, coalesce(sum(r.cost_brl), 0) as cost
        from core.ai_requests r where ${period} and r.status = 'ok'
        group by r.feature order by cost desc`);
      const { rows: byPerson } = await tx.execute<{
        user_id: string | null;
        name: string | null;
        requests: number;
        cost: string;
      }>(sql`select r.user_id, u.full_name as name, count(*)::int as requests,
          coalesce(sum(r.cost_brl), 0) as cost
        from core.ai_requests r left join core.users u on u.id = r.user_id
        where ${period} and r.status = 'ok'
        group by r.user_id, u.full_name order by cost desc limit 50`);
      const { rows: byModel } = await tx.execute<{
        provider: string | null;
        model: string | null;
        requests: number;
        input: string;
        output: string;
        cost: string;
      }>(sql`select r.provider, r.model, count(*)::int as requests,
          coalesce(sum(r.input_tokens), 0) as input, coalesce(sum(r.output_tokens), 0) as output,
          coalesce(sum(r.cost_brl), 0) as cost
        from core.ai_requests r where ${period} and r.status = 'ok'
        group by r.provider, r.model order by cost desc`);
      const { rows: recent } = await tx.execute<{
        id: string;
        created_at: Date;
        feature: AiFeatureName;
        operation: string;
        name: string | null;
        model: string | null;
        status: AiUsageSummary['recent'][number]['status'];
        error_kind: string | null;
        cost_brl: string;
        duration_ms: number | null;
      }>(sql`select r.id, r.created_at, r.feature, r.operation, u.full_name as name, r.model,
          r.status, r.error_kind, r.cost_brl, r.duration_ms
        from core.ai_requests r left join core.users u on u.id = r.user_id
        where ${period} order by r.created_at desc limit 100`);
      const t = totals[0]!;
      return {
        month,
        budgetBrl: s.monthlyBudgetBrl,
        spentBrl: Number(t.spent),
        requests: t.requests,
        errors: t.errors,
        blocked: t.blocked,
        priceMissing: t.missing,
        byFeature: byFeature.map((r) => ({
          feature: r.feature,
          requests: r.requests,
          costBrl: Number(r.cost),
        })),
        byPerson: byPerson.map((r) => ({
          userId: r.user_id,
          name: r.user_id ? (r.name ?? 'Pessoa removida') : 'Processamento automático',
          requests: r.requests,
          costBrl: Number(r.cost),
        })),
        byModel: byModel.map((r) => ({
          provider: r.provider,
          model: r.model,
          requests: r.requests,
          inputTokens: Number(r.input),
          outputTokens: Number(r.output),
          costBrl: Number(r.cost),
        })),
        recent: recent.map((r) => ({
          id: r.id,
          createdAt: new Date(r.created_at).toISOString(),
          feature: r.feature,
          operation: r.operation,
          person: r.name,
          model: r.model,
          status: r.status,
          errorKind: r.error_kind,
          costBrl: Number(r.cost_brl),
          durationMs: r.duration_ms,
        })),
      };
    });
  }
}
