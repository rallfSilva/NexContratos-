import { Body, Controller, Get, Inject, Optional, Param, Put, Req, Res } from '@nestjs/common';
import { platformMaintenanceSchema, type TenantLimitCode } from '@nexmind/contracts';
import type { Request, Response } from 'express';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseInput } from '../../common/validation/zod';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { REDIS } from '../../infra/redis/redis.module';
import { OBJECT_STORAGE, type ObjectStorage } from '../files/object-storage';
import { PlatformAuditService } from './platform-audit.service';
import { PlatformDb } from './platform-db.service';
import { canSeePrices } from './platform-plans.controller';

const CHECK_TIMEOUT_MS = 3000;
const idSchema = z.uuid();
const exportSchema = z.enum(['clientes', 'assinaturas', 'consumo']);

/** Filas do worker (mesmos nomes de apps/worker/src/queues.ts, prefixo padrão do BullMQ). */
export const WORKER_QUEUES = [
  'notifications',
  'integrations',
  'alerts',
  'files',
  'reports',
  'documents',
  'ai',
  'report-schedules',
] as const;

type CheckStatus = 'up' | 'warn' | 'down' | 'not_configured';

interface HealthCheckRow {
  key: string;
  label: string;
  status: CheckStatus;
  latencyMs: number | null;
  detail: string;
}

/** O que não é medido nesta fase (decisão D8): aparece como "não monitorado", com o motivo. */
export const NOT_MONITORED = [
  {
    label: 'CPU e memória dos servidores',
    detail: 'Sem coletor de métricas (Prometheus/Grafana).',
  },
  {
    label: 'Latência por rota da API',
    detail: 'Sem coletor de métricas; só os logs estruturados.',
  },
  { label: 'Taxa de erros HTTP (5xx)', detail: 'Sem agregação de logs; consulte os logs da API.' },
  { label: 'Processo do worker', detail: 'Medido só pelas filas (aguardando, atrasadas, falhas).' },
  { label: 'Entrega de e-mails', detail: 'Sem retorno do servidor SMTP além do envio.' },
];

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value?: T; error?: string }> {
  const start = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    const value = await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('sem resposta em 3 s')), CHECK_TIMEOUT_MS);
      }),
    ]);
    return { ms: Math.round(performance.now() - start), value };
  } catch (error) {
    return { ms: Math.round(performance.now() - start), error: (error as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV para planilhas em português: separador ";" e BOM para acentos no Excel. */
export function toCsv(header: string[], rows: unknown[][]): string {
  return `\uFEFF${[header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
}

const money = (cents: number | null) =>
  cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');

/**
 * Operação do Painel NexMind (fase 14, entrega 4): resumo com números reais, saúde ao vivo,
 * histórico de consumo, exportações CSV e o aviso de manutenção. Sem conteúdo dos órgãos: só
 * contagens e somas.
 */
@Platform()
@Controller({ path: 'platform', version: '1' })
export class PlatformOperationsController {
  constructor(
    private readonly db: PlatformDb,
    private readonly audit: PlatformAuditService,
    @Inject(ENV) private readonly env: Env,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Optional() @Inject(REDIS) private readonly redis?: Redis,
  ) {}

  @Get('summary')
  @PlatformPermission('platform:tenants:read')
  async summary(@Req() req: Request) {
    const prices = canSeePrices(req);
    const [tenants, subs, [totals], [usage], [over80]] = await Promise.all([
      this.db.query<{ status: string; n: number }>(
        'select status, count(*)::int as n from core.tenants group by status',
      ),
      this.db.query<{ status: string; n: number }>(
        `select s.status, count(*)::int as n from core.subscriptions s
         join core.tenants t on t.id = s.tenant_id
         where s.status in ('trial', 'active', 'irregular', 'suspended') group by s.status`,
      ),
      this.db.query<{
        expiring_60: number;
        overdue_invoices: number;
        contracted_monthly: number | null;
        received_month: number | null;
      }>(`
        select
          (select count(*)::int from core.subscriptions
            where status in ('trial', 'active', 'irregular', 'suspended')
              and ends_on between current_date and current_date + 60) as expiring_60,
          (select count(*)::int from core.subscription_invoices
            where paid_on is null and due_on < current_date) as overdue_invoices,
          (select sum(monthly_value_cents)::float8 from core.subscriptions
            where status in ('active', 'irregular')) as contracted_monthly,
          (select sum(amount_cents)::float8 from core.subscription_invoices
            where paid_on >= date_trunc('month', current_date)) as received_month`),
      this.db.query<{
        users_active: number | null;
        storage_bytes: number | null;
        ai_cost_cents: number | null;
        updated_at: Date | null;
      }>(`
        select sum(value) filter (where counter_code = 'users_active')::float8 as users_active,
               sum(value) filter (where counter_code = 'storage_bytes')::float8 as storage_bytes,
               sum(value) filter (where counter_code = 'ai_cost_cents')::float8 as ai_cost_cents,
               max(updated_at) as updated_at
        from core.usage_counters where period = date_trunc('month', current_date)::date`),
      this.db.query<{ n: number }>(`
        select count(distinct t.id)::int as n
        from core.tenants t, lateral core.tenant_limits_status(t.id) l
        where t.status <> 'terminated' and l.limit_value > 0 and l.used * 100 >= l.limit_value * 80`),
    ]);
    return {
      totalTenants: tenants.reduce((sum, r) => sum + r.n, 0),
      tenantsByStatus: Object.fromEntries(tenants.map((r) => [r.status, r.n])),
      subscriptionsByStatus: Object.fromEntries(subs.map((r) => [r.status, r.n])),
      expiringIn60Days: totals!.expiring_60,
      overdueInvoices: totals!.overdue_invoices,
      pricesVisible: prices,
      contractedMonthlyCents: prices ? (totals!.contracted_monthly ?? 0) : null,
      receivedThisMonthCents: prices ? (totals!.received_month ?? 0) : null,
      usage: usage?.updated_at
        ? {
            activeUsers: usage.users_active ?? 0,
            storageBytes: usage.storage_bytes ?? 0,
            aiCostCents: usage.ai_cost_cents ?? 0,
            updatedAt: usage.updated_at.toISOString(),
          }
        : null,
      tenantsOver80Percent: over80?.n ?? 0,
    };
  }

  /** Checagens ao vivo, com tempo de resposta. O que não é medido aparece como tal. */
  @Get('health')
  @PlatformPermission('platform:health:read')
  async health() {
    const checkedAt = new Date().toISOString();
    const checks = await Promise.all([
      this.checkPostgres(),
      this.checkRedis(),
      this.checkStorage(),
      this.checkKeycloak(),
    ]);
    const [queues, pncp, ai] = await Promise.all([
      this.queues(),
      this.db.query<{ tenants: number; ok: number; failed: number; last_at: Date | null }>(`
        select count(*)::int as tenants,
               count(*) filter (where result = 'ok')::int as ok,
               count(*) filter (where result <> 'ok')::int as failed,
               max(finished_at) as last_at
        from (select distinct on (tenant_id) tenant_id, result, finished_at
                from core.integration_health_checks
               where connector = 'pncp' and status = 'concluido'
               order by tenant_id, finished_at desc) x`),
      this.db.query<{ requests_24h: string; errors_24h: string; last_error_at: Date | null }>(
        'select * from core.platform_ai_health()',
      ),
    ]);
    const p = pncp[0]!;
    const a = ai[0]!;
    return {
      checkedAt,
      checks,
      queues,
      pncp: {
        tenantsChecked: p.tenants,
        ok: p.ok,
        failed: p.failed,
        lastCheckAt: p.last_at?.toISOString() ?? null,
      },
      ai: {
        requests24h: Number(a.requests_24h),
        errors24h: Number(a.errors_24h),
        lastErrorAt: a.last_error_at?.toISOString() ?? null,
      },
      notMonitored: NOT_MONITORED,
    };
  }

  /** Consumo mês a mês de um cliente (últimos 12 meses gravados) contra o contratado. */
  @Get('tenants/:id/usage')
  @PlatformPermission('platform:usage:read')
  async usage(@Param('id') rawId: string) {
    const id = parseInput(idSchema, rawId);
    const [tenant] = await this.db.query('select 1 from core.tenants where id = $1', [id]);
    if (!tenant) throw new ProblemException('notFound');
    const rows = await this.db.query<{ period: string; counter_code: string; value: number }>(
      `select period::text, counter_code, value::float8 from core.usage_counters
       where tenant_id = $1 and period >= date_trunc('month', current_date) - interval '11 months'
       order by period desc, counter_code`,
      [id],
    );
    const limits = await this.db.query<{ limit_code: TenantLimitCode; limit_value: string | null }>(
      'select limit_code, limit_value::text from core.tenant_limits_status($1)',
      [id],
    );
    const months = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const m = months.get(r.period) ?? {};
      m[r.counter_code] = r.value;
      months.set(r.period, m);
    }
    return {
      contracted: Object.fromEntries(
        limits.map((l) => [l.limit_code, l.limit_value === null ? null : Number(l.limit_value)]),
      ),
      months: [...months.entries()].map(([period, counters]) => ({ period, counters })),
    };
  }

  @Get('exports/:kind')
  @PlatformPermission('platform:tenants:read')
  async export(
    @Req() req: Request,
    @Param('kind') rawKind: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const kind = parseInput(exportSchema, rawKind.replace(/\.csv$/, ''));
    const prices = canSeePrices(req);
    let csv: string;
    if (kind === 'clientes') {
      const rows = await this.db.query<Record<string, unknown>>(`
        select t.name, t.slug, t.sphere, t.status, t.billing_cnpj, t.contact_name, t.contact_email,
               t.contracted_on::text, t.usage_started_on::text, t.ended_on::text, p.name as plan
        from core.tenants t
        left join lateral (select plan_id from core.subscriptions s where s.tenant_id = t.id
                           order by s.starts_on desc limit 1) s on true
        left join core.plans p on p.id = s.plan_id
        order by t.name`);
      csv = toCsv(
        [
          'Cliente',
          'Endereço',
          'Esfera',
          'Situação',
          'CNPJ',
          'Contato',
          'E-mail do contato',
          'Contratado em',
          'Uso desde',
          'Encerrado em',
          'Plano',
        ],
        rows.map((r) => [
          r.name,
          r.slug,
          r.sphere,
          r.status,
          r.billing_cnpj,
          r.contact_name,
          r.contact_email,
          r.contracted_on,
          r.usage_started_on,
          r.ended_on,
          r.plan,
        ]),
      );
    } else if (kind === 'assinaturas') {
      const rows = await this.db.query<
        Record<string, unknown> & {
          contract_value_cents: number | null;
          monthly_value_cents: number | null;
        }
      >(`
        select t.name as tenant, p.name as plan, s.status, s.procurement_modality, s.process_number,
               s.contract_number, s.signed_on::text, s.starts_on::text, s.ends_on::text,
               s.contract_value_cents::float8, s.monthly_value_cents::float8, s.pncp_url
        from core.subscriptions s
        join core.tenants t on t.id = s.tenant_id join core.plans p on p.id = s.plan_id
        order by t.name, s.starts_on desc`);
      csv = toCsv(
        [
          'Cliente',
          'Plano',
          'Situação',
          'Modalidade',
          'Processo',
          'Contrato ou ata',
          'Assinado em',
          'Início',
          'Fim',
          'Valor global (R$)',
          'Valor mensal (R$)',
          'PNCP',
        ],
        rows.map((r) => [
          r.tenant,
          r.plan,
          r.status,
          r.procurement_modality,
          r.process_number,
          r.contract_number,
          r.signed_on,
          r.starts_on,
          r.ends_on,
          prices ? money(r.contract_value_cents) : 'restrito',
          prices ? money(r.monthly_value_cents) : 'restrito',
          r.pncp_url,
        ]),
      );
    } else {
      if (!req.platformUser!.permissions.includes('platform:usage:read')) {
        throw new ProblemException('permissionDenied', undefined, {
          missing: ['platform:usage:read'],
        });
      }
      const rows = await this.db.query<Record<string, unknown>>(`
        select t.name as tenant, u.period::text, u.counter_code, u.value::text
        from core.usage_counters u join core.tenants t on t.id = u.tenant_id
        where u.period >= date_trunc('month', current_date) - interval '11 months'
        order by t.name, u.period desc, u.counter_code`);
      csv = toCsv(
        ['Cliente', 'Mês', 'Contador', 'Valor'],
        rows.map((r) => [r.tenant, String(r.period).slice(0, 7), r.counter_code, r.value]),
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="nexmind-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    return csv;
  }

  @Get('settings')
  @PlatformPermission()
  async settings() {
    const [row] = await this.db.query<{
      value: { message: string; level: string };
      updated_at: Date;
    }>(`select value, updated_at from core.platform_settings where key = 'maintenance_notice'`);
    return {
      maintenanceNotice: row ? { ...row.value, updatedAt: row.updated_at.toISOString() } : null,
    };
  }

  /** Aviso de manutenção exibido no app de todos os órgãos. Mensagem vazia tira o aviso. */
  @Put('settings/maintenance')
  @PlatformPermission('platform:settings:manage')
  async setMaintenance(@Req() req: Request, @Body() raw: unknown) {
    const body = parseBody(platformMaintenanceSchema, raw);
    return this.db.transaction(async (tx) => {
      const [before] = await tx.query<{ value: unknown }>(
        `select value from core.platform_settings where key = 'maintenance_notice' for update`,
      );
      if (body.message === null) {
        await tx.query(`delete from core.platform_settings where key = 'maintenance_notice'`);
      } else {
        await tx.query(
          `insert into core.platform_settings (key, value, updated_by)
           values ('maintenance_notice', $1::jsonb, $2)
           on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by`,
          [JSON.stringify({ message: body.message, level: body.level }), req.platformUser!.id],
        );
      }
      await this.audit.record(tx, req, {
        action: 'platform.settings.maintenance',
        entityType: 'platform_settings',
        entityId: 'maintenance_notice',
        before: before?.value ?? null,
        after: body.message === null ? null : { message: body.message, level: body.level },
        reason: body.reason,
      });
      return {
        maintenanceNotice:
          body.message === null ? null : { message: body.message, level: body.level },
      };
    });
  }

  private async checkPostgres(): Promise<HealthCheckRow> {
    const r = await timed(() => this.db.query('select 1'));
    return {
      key: 'postgres',
      label: 'Banco de dados (PostgreSQL)',
      status: r.error ? 'down' : 'up',
      latencyMs: r.ms,
      detail: r.error ?? 'Respondeu à consulta.',
    };
  }

  private async checkRedis(): Promise<HealthCheckRow> {
    const redis = this.redis;
    if (!redis) {
      return {
        key: 'redis',
        label: 'Filas e cache (Redis)',
        status: 'not_configured',
        latencyMs: null,
        detail: 'Sem conexão configurada nesta instância.',
      };
    }
    const r = await timed(async () => {
      if (redis.status === 'wait' || redis.status === 'end') await redis.connect();
      return redis.ping();
    });
    return {
      key: 'redis',
      label: 'Filas e cache (Redis)',
      status: r.error ? 'down' : 'up',
      latencyMs: r.ms,
      detail: r.error ?? 'Respondeu ao PING.',
    };
  }

  private async checkStorage(): Promise<HealthCheckRow> {
    const label = 'Armazenamento de arquivos (S3)';
    if (!this.storage.ping) {
      return {
        key: 'storage',
        label,
        status: 'not_configured',
        latencyMs: null,
        detail: 'Sem verificação disponível.',
      };
    }
    const r = await timed(() => this.storage.ping!());
    if (!r.error && r.value === false) {
      return {
        key: 'storage',
        label,
        status: 'not_configured',
        latencyMs: null,
        detail: 'S3 não configurado.',
      };
    }
    return {
      key: 'storage',
      label,
      status: r.error ? 'down' : 'up',
      latencyMs: r.ms,
      detail: r.error
        ? `Bucket sem resposta: ${r.error}`
        : `Bucket ${this.storage.bucket} respondeu.`,
    };
  }

  private async checkKeycloak(): Promise<HealthCheckRow> {
    const r = await timed(async () => {
      const res = await fetch(this.env.OIDC_JWKS_URL, {
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return true;
    });
    return {
      key: 'keycloak',
      label: 'Login (Keycloak)',
      status: r.error ? 'down' : 'up',
      latencyMs: r.ms,
      detail: r.error
        ? `Chaves de assinatura sem resposta: ${r.error}`
        : 'Chaves de assinatura publicadas.',
    };
  }

  /** Filas do BullMQ lidas direto do Redis (aguardando, em execução, atrasadas e com falha). */
  private async queues() {
    const redis = this.redis;
    if (!redis) return null;
    const r = await timed(async () => {
      if (redis.status === 'wait' || redis.status === 'end') await redis.connect();
      const pipe = redis.pipeline();
      for (const q of WORKER_QUEUES) {
        pipe.llen(`bull:${q}:wait`);
        pipe.llen(`bull:${q}:active`);
        pipe.zcard(`bull:${q}:delayed`);
        pipe.zcard(`bull:${q}:failed`);
      }
      return pipe.exec();
    });
    if (r.error || !r.value) return null;
    const n = (i: number) => Number(r.value![i]?.[1] ?? 0);
    return WORKER_QUEUES.map((name, i) => ({
      name,
      waiting: n(i * 4),
      active: n(i * 4 + 1),
      delayed: n(i * 4 + 2),
      failed: n(i * 4 + 3),
    }));
  }
}
