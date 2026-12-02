import { Controller, Get } from '@nestjs/common';
import type {
  DashboardAlert,
  DashboardAlerts,
  DashboardSummary,
  Indicator,
  MyDashboard,
  RecentActivity,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { AnyMember } from '../../common/policy/access-policy.decorators';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';
import { ExtensionRegistry, type ExtensionContext } from '../extensions/extension-registry';

const CONTRACTS_PENDING = 'Disponível quando o módulo de contratos for liberado.';
const AMENDMENTS_PENDING = 'Depende do módulo de aditivos e apostilamentos (fase 04).';
const FINANCE_PENDING = 'Depende do módulo financeiro (fase 07).';
const INSPECTION_PENDING = 'Depende do módulo de fiscalização (fase 06).';

/** Motivo padrão de cada indicador contratual enquanto nenhum produto o atende. */
const DEFAULT_REASON: Record<string, string> = {
  'finance.updated': AMENDMENTS_PENDING,
  'finance.committed': FINANCE_PENDING,
  'finance.liquidated': FINANCE_PENDING,
  'finance.paid': FINANCE_PENDING,
  'finance.balance': FINANCE_PENDING,
  'inspection.pending': INSPECTION_PENDING,
};

/** Indicadores contratuais previstos. Ficam indisponíveis até o domínio existir (fase 02B). */
const CONTRACT_INDICATORS: [string, string][] = [
  ['contracts.total', 'Total de contratos'],
  ['contracts.active', 'Contratos ativos'],
  ['contracts.closed', 'Contratos encerrados'],
  ['contracts.suspended', 'Contratos suspensos'],
  ['contracts.expiring', 'Próximos do vencimento'],
  ['finance.global', 'Valor global contratado'],
  ['finance.updated', 'Valor atualizado'],
  ['finance.committed', 'Valor empenhado'],
  ['finance.liquidated', 'Valor liquidado'],
  ['finance.paid', 'Valor pago'],
  ['finance.balance', 'Saldo contratual'],
  ['inspection.pending', 'Fiscalizações pendentes'],
];

const CONTRACT_ALERTS = [
  'Contratos próximos do vencimento',
  'Garantias vencendo',
  'Fiscalizações atrasadas',
  'Pendências documentais',
  'Notas fiscais pendentes',
  'Ocorrências críticas',
  'Contratos com saldo baixo',
  'Certidões vencidas',
];

async function count(tx: Transaction, query: ReturnType<typeof sql>): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(query);
  return rows[0]?.n ?? 0;
}

interface ActivityRow {
  sequence: string;
  occurred_at: Date;
  actor: string | null;
  action: string;
  entity_type: string;
  [key: string]: unknown;
}

const toActivity = (r: ActivityRow) => ({
  sequence: Number(r.sequence),
  occurredAt: new Date(r.occurred_at).toISOString(),
  actor: r.actor,
  action: r.action,
  entityType: r.entity_type,
});

/**
 * Dashboard do órgão e "Minha área". Tudo vem do banco no contexto do órgão (RLS); cada
 * bloco só é calculado quando o perfil tem a permissão correspondente.
 */
@Controller({ version: '1' })
export class DashboardController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly extensions: ExtensionRegistry,
  ) {}

  @Get('dashboard/summary')
  @AnyMember()
  summary(@CurrentTenant() tenant: TenantRequestContext): Promise<DashboardSummary> {
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      const core: Indicator[] = [];
      const ok = (
        key: string,
        label: string,
        value: number,
        hint: string | null,
        href: string | null,
      ): Indicator => ({ key, label, status: 'available', value, hint, href });

      if (perms.has('core:user:read')) {
        core.push(
          ok(
            'users.active',
            'Usuários ativos',
            await count(
              tx,
              sql`select count(*)::int as n from core.memberships where status = 'active'`,
            ),
            'Servidores com vínculo ativo',
            '/usuarios?situacao=active',
          ),
          ok(
            'users.invited',
            'Convites pendentes',
            await count(
              tx,
              sql`select count(*)::int as n from core.memberships where status = 'invited'`,
            ),
            'Aguardando o primeiro acesso',
            '/usuarios?situacao=invited',
          ),
        );
      }
      if (perms.has('core:org_unit:read')) {
        core.push(
          ok(
            'org.organizations',
            'Entidades (CNPJ)',
            await count(tx, sql`select count(*)::int as n from core.organizations`),
            null,
            '/unidades',
          ),
          ok(
            'org.units',
            'Unidades administrativas',
            await count(tx, sql`select count(*)::int as n from core.organizational_units`),
            null,
            '/unidades',
          ),
        );
      }
      if (perms.has('core:notification:read')) {
        core.push(
          ok(
            'notifications.unread',
            'Suas notificações não lidas',
            await count(
              tx,
              sql`select count(*)::int as n from core.notifications
                  where user_id = ${tenant.userId} and channel = 'in_app' and read_at is null`,
            ),
            null,
            '/notificacoes?status=unread',
          ),
        );
      }
      if (perms.has('core:access_log:read')) {
        core.push(
          ok(
            'security.failed_logins',
            'Falhas de autenticação (7 dias)',
            await count(
              tx,
              sql`select count(*)::int as n from core.access_logs
                  where event = 'login_failed' and occurred_at > now() - interval '7 days'`,
            ),
            null,
            '/acessos',
          ),
        );
      }

      return {
        generatedAt: new Date().toISOString(),
        core,
        contracts: await this.contractIndicators({ tx, tenant, permissions: perms }),
      };
    });
  }

  /** Alertas calculados a partir de dados reais do núcleo. */
  @Get('dashboard/alerts')
  @AnyMember()
  alerts(@CurrentTenant() tenant: TenantRequestContext): Promise<DashboardAlerts> {
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      const items: DashboardAlert[] = [];

      if (perms.has('core:audit:verify')) {
        const integrity = await this.audit.verify(tx);
        if (!integrity.valid) {
          items.push({
            key: 'audit.chain_broken',
            severity: 'critical',
            type: 'Auditoria',
            title: 'Trilha de auditoria com elo quebrado',
            description: `A verificação parou no evento ${integrity.brokenSequence ?? '?'}: ${integrity.reason ?? 'motivo não informado'}.`,
            occurredAt: null,
            responsible: null,
            href: '/auditoria',
          });
        }
      }

      if (perms.has('core:access_log:read')) {
        const { rows } = await tx.execute<{ n: number; last: Date | null }>(sql`
          select count(*)::int as n, max(occurred_at) as last from core.access_logs
          where event = 'login_failed' and occurred_at > now() - interval '24 hours'
        `);
        const r = rows[0];
        if (r && r.n >= 5) {
          items.push({
            key: 'security.failed_logins',
            severity: 'warn',
            type: 'Segurança',
            title: `${r.n} falhas de autenticação nas últimas 24 horas`,
            description: 'Verifique se há tentativas indevidas de acesso.',
            occurredAt: r.last ? new Date(r.last).toISOString() : null,
            responsible: null,
            href: '/acessos',
          });
        }
      }

      if (perms.has('core:user:read')) {
        const { rows } = await tx.execute<{ n: number; oldest: Date | null }>(sql`
          select count(*)::int as n, min(created_at) as oldest from core.memberships
          where status = 'invited' and created_at < now() - interval '7 days'
        `);
        const r = rows[0];
        if (r && r.n > 0) {
          items.push({
            key: 'users.stale_invites',
            severity: 'info',
            type: 'Acesso',
            title: `${r.n} convite${r.n === 1 ? '' : 's'} sem resposta há mais de 7 dias`,
            description: 'Confirme se essas pessoas ainda precisam de acesso.',
            occurredAt: r.oldest ? new Date(r.oldest).toISOString() : null,
            responsible: null,
            href: '/usuarios?situacao=invited',
          });
        }
      }

      const order = { critical: 0, warn: 1, info: 2 } as const;
      const covered = new Set<string>();
      for (const c of this.extensions.dashboard) {
        const r = await c.alerts({ tx, tenant, permissions: perms });
        items.push(...r.items);
        for (const t of r.covered) covered.add(t);
      }
      items.sort((a, b) => order[a.severity] - order[b.severity]);
      return { items, unavailable: CONTRACT_ALERTS.filter((t) => !covered.has(t)) };
    });
  }

  /** Últimas movimentações: do órgão para quem lê auditoria; senão, só as próprias. */
  @Get('dashboard/recent-activity')
  @AnyMember()
  recentActivity(@CurrentTenant() tenant: TenantRequestContext): Promise<RecentActivity> {
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      const tenantScope = perms.has('core:audit:read');
      const { rows } = await tx.execute<ActivityRow>(sql`
        select a.sequence, a.occurred_at, u.full_name as actor, a.action, a.entity_type
        from core.audit_logs a
        left join core.users u on u.id = a.actor_user_id
        where ${tenantScope} or a.actor_user_id = ${tenant.userId}
        order by a.sequence desc
        limit 10
      `);
      return { scope: tenantScope ? 'tenant' : 'own', items: rows.map(toActivity) };
    });
  }

  /** Minha área: dados do próprio usuário no órgão. */
  @Get('me/dashboard')
  @AnyMember()
  me(@CurrentTenant() tenant: TenantRequestContext): Promise<MyDashboard> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: users } = await tx.execute<{ full_name: string | null; email: string | null }>(
        sql`select full_name, email from core.users where id = ${tenant.userId}`,
      );
      const { rows: roles } = await tx.execute<{
        name: string;
        organization: string | null;
        unit: string | null;
      }>(sql`
        select r.name, o.name as organization, ou.name as unit
        from core.user_roles ur
        join core.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
        left join core.organizations o on o.tenant_id = ur.tenant_id and o.id = ur.organization_id
        left join core.organizational_units ou
          on ou.tenant_id = ur.tenant_id and ou.id = ur.organizational_unit_id
        where ur.membership_id = ${tenant.membershipId}
        order by r.name
      `);
      const unread = await count(
        tx,
        sql`select count(*)::int as n from core.notifications
            where user_id = ${tenant.userId} and channel = 'in_app' and read_at is null`,
      );
      const { rows: notes } = await tx.execute<{
        id: string;
        title: string;
        created_at: Date;
        read_at: Date | null;
      }>(sql`
        select id, title, created_at, read_at from core.notifications
        where user_id = ${tenant.userId} and channel = 'in_app'
        order by created_at desc limit 5
      `);
      const { rows: activity } = await tx.execute<ActivityRow>(sql`
        select a.sequence, a.occurred_at, null::text as actor, a.action, a.entity_type
        from core.audit_logs a where a.actor_user_id = ${tenant.userId}
        order by a.sequence desc limit 10
      `);
      const permissions = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      let assignments: MyDashboard['assignments'] = null;
      for (const c of this.extensions.dashboard) {
        const found = await c.assignments({ tx, tenant, permissions });
        if (found) assignments = [...(assignments ?? []), ...found];
      }
      return {
        user: { name: users[0]?.full_name ?? null, email: users[0]?.email ?? null },
        roles: roles.map((r) => ({ name: r.name, organization: r.organization, unit: r.unit })),
        unreadNotifications: unread,
        recentNotifications: notes.map((n) => ({
          id: n.id,
          title: n.title,
          createdAt: new Date(n.created_at).toISOString(),
          read: n.read_at !== null,
        })),
        recentActivity: activity.map(toActivity),
        assignments,
        unavailable: [
          ...(assignments === null
            ? [{ key: 'contracts', label: 'Contratos sob sua responsabilidade' }]
            : []),
          { key: 'inspections', label: 'Fiscalizações atribuídas' },
          { key: 'tasks', label: 'Tarefas pendentes' },
          { key: 'occurrences', label: 'Ocorrências para análise' },
          { key: 'documents', label: 'Documentos aguardando providências' },
          { key: 'deadlines', label: 'Próximos prazos' },
        ],
      };
    });
  }

  /** Indicadores contratuais: os atendidos por um produto substituem os indisponíveis. */
  private async contractIndicators(ctx: ExtensionContext): Promise<Indicator[]> {
    const provided = new Map<string, Indicator>();
    for (const c of this.extensions.dashboard) {
      for (const i of await c.indicators(ctx)) provided.set(i.key, i);
    }
    return CONTRACT_INDICATORS.map(
      ([key, label]) =>
        provided.get(key) ?? {
          key,
          label,
          status: 'unavailable' as const,
          reason: DEFAULT_REASON[key] ?? CONTRACTS_PENDING,
        },
    );
  }
}
