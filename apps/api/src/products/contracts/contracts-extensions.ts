import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  CERTIFICATE_KINDS,
  CONTRACT_STATUS,
  type ContractStatus,
  DESIGNATION_ROLES,
  type DashboardAlert,
  type DesignationRole,
  type Indicator,
  type MyAssignment,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { formatCnpj, maskCpf } from '@nexmind/shared';
import { type ExtensionContext, ExtensionRegistry } from '../../core/extensions/extension-registry';
import { ContractAccess } from './contract-access.service';
import { certificateAlertDays } from './supplier-registry.service';

/** Janela padrão do alerta de vencimento; o órgão ajusta em `contracts.expiry_alert_days`. */
const DEFAULT_EXPIRY_DAYS = 90;

const CONTRACT_KEYS: [string, string][] = [
  ['contracts.total', 'Total de contratos'],
  ['contracts.active', 'Contratos ativos'],
  ['contracts.closed', 'Contratos encerrados'],
  ['contracts.suspended', 'Contratos suspensos'],
  ['contracts.expiring', 'Próximos do vencimento'],
  ['finance.global', 'Valor global contratado'],
  ['finance.updated', 'Valor atualizado'],
];

async function moduleEnabled(tx: Transaction, code: string): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(
    sql`select core.module_enabled(${code}) as ok`,
  );
  return rows[0]?.ok === true;
}

async function expiryDays(tx: Transaction): Promise<number> {
  const { rows } = await tx.execute<{ value: unknown }>(
    sql`select value from core.tenant_settings where key = 'contracts.expiry_alert_days'`,
  );
  const v = Number(rows[0]?.value);
  return Number.isInteger(v) && v > 0 && v <= 365 ? v : DEFAULT_EXPIRY_DAYS;
}

const canReadContracts = (p: Set<string>) =>
  p.has('contracts:contract:read') || p.has('contracts:contract:read_assigned');

/**
 * Liga o módulo de contratos ao painel, à Minha área e à busca global do core. Tudo passa pelo
 * alcance de leitura do perfil (escopo U ou designação D) e pelo módulo do plano.
 */
@Injectable()
export class ContractsExtensions implements OnModuleInit {
  constructor(
    private readonly registry: ExtensionRegistry,
    private readonly access: ContractAccess,
  ) {}

  onModuleInit(): void {
    this.registry.registerDashboard({
      indicators: (ctx) => this.indicators(ctx),
      alerts: (ctx) => this.alerts(ctx),
      assignments: (ctx) => this.assignments(ctx),
    });
    this.registry.registerSearch({
      type: 'contratos',
      allowed: async (ctx) =>
        canReadContracts(ctx.permissions) && (await moduleEnabled(ctx.tx, 'contracts.core')),
      run: (ctx, pattern, limit) => this.searchContracts(ctx, pattern, limit),
    });
    this.registry.registerSearch({
      type: 'fornecedores',
      allowed: async (ctx) =>
        ctx.permissions.has('contracts:supplier:read') &&
        (await moduleEnabled(ctx.tx, 'contracts.registry')),
      run: (ctx, pattern, limit) => this.searchSuppliers(ctx, pattern, limit),
    });
  }

  private async indicators({ tx, tenant, permissions }: ExtensionContext): Promise<Indicator[]> {
    if (!(await moduleEnabled(tx, 'contracts.core'))) return [];
    if (!canReadContracts(permissions)) {
      return CONTRACT_KEYS.map(([key, label]) => ({
        key,
        label,
        status: 'unavailable' as const,
        reason: 'Seu perfil não consulta contratos.',
      }));
    }
    const v = await this.access.visibility(tx, tenant);
    const days = await expiryDays(tx);
    const { rows } = await tx.execute<{
      total: number;
      active: number;
      closed: number;
      suspended: number;
      expiring: number;
      global_value: string;
      current_value: string;
    }>(sql`
      select
        count(*) filter (where c.status <> 'cancelled')::int as total,
        count(*) filter (where c.status = 'active')::int as active,
        count(*) filter (where c.status in ('closed', 'terminated'))::int as closed,
        count(*) filter (where c.status = 'suspended')::int as suspended,
        count(*) filter (where c.status = 'active'
          and c.ends_on between current_date and current_date + ${days}::int)::int as expiring,
        coalesce(sum(cv.original_value) filter (where c.status in ('active', 'suspended')), 0)::text
          as global_value,
        coalesce(sum(cv.current_value) filter (where c.status in ('active', 'suspended')), 0)::text
          as current_value
      from contracts.contracts c
      join contracts.contract_values cv on cv.contract_id = c.id
      where c.deleted_at is null and ${v.where}`);
    const r = rows[0]!;
    const scopeHint = v.scope === 'assigned' ? 'Contratos em que você está designado' : null;
    const ok = (
      key: string,
      label: string,
      value: number,
      href: string,
      hint: string | null = scopeHint,
    ): Indicator => ({ key, label, status: 'available', value, hint, href });
    /** Soma em reais: o texto decimal exato vai em `amount`; `value` é só aproximação. */
    const money = (key: string, label: string, amount: string, hint: string): Indicator =>
      permissions.has('contracts:contract:value_read')
        ? {
            key,
            label,
            status: 'available',
            value: Number(amount),
            amount,
            format: 'currency',
            hint,
            href: '/contratos?situacao=active',
          }
        : { key, label, status: 'unavailable', reason: 'Seu perfil não consulta valores.' };
    return [
      ok(
        'contracts.total',
        'Total de contratos',
        r.total,
        '/contratos',
        scopeHint ?? 'Exceto rascunhos cancelados',
      ),
      ok('contracts.active', 'Contratos vigentes', r.active, '/contratos?situacao=active'),
      ok(
        'contracts.closed',
        'Contratos encerrados',
        r.closed,
        '/contratos?situacao=closed',
        'Inclui os rescindidos',
      ),
      ok(
        'contracts.suspended',
        'Contratos suspensos',
        r.suspended,
        '/contratos?situacao=suspended',
      ),
      ok(
        'contracts.expiring',
        'Próximos do vencimento',
        r.expiring,
        `/contratos?vencendo=${days}`,
        `Vigentes que terminam em até ${days} dias`,
      ),
      money(
        'finance.global',
        'Valor global contratado',
        r.global_value,
        'Valor original dos contratos vigentes e suspensos',
      ),
      money(
        'finance.updated',
        'Valor atualizado',
        r.current_value,
        'Original com acréscimos, supressões, reajustes e revisões',
      ),
    ];
  }

  private async alerts(
    ctx: ExtensionContext,
  ): Promise<{ items: DashboardAlert[]; covered: string[] }> {
    const contracts = await this.contractAlerts(ctx);
    const certificates = await this.certificateAlerts(ctx);
    return {
      items: [...contracts.items, ...certificates.items],
      covered: [...contracts.covered, ...certificates.covered],
    };
  }

  /** Certidões de fornecedores ativos vencidas ou a vencer (só as vigentes de cada tipo). */
  private async certificateAlerts({
    tx,
    permissions,
  }: ExtensionContext): Promise<{ items: DashboardAlert[]; covered: string[] }> {
    if (
      !(await moduleEnabled(tx, 'contracts.registry')) ||
      !permissions.has('contracts:supplier:read')
    ) {
      return { items: [], covered: [] };
    }
    const days = await certificateAlertDays(tx);
    const { rows } = await tx.execute<{ expired: number; expiring: number }>(sql`
      select
        count(distinct d.supplier_id) filter (where d.valid_until < current_date)::int as expired,
        count(distinct d.supplier_id) filter (where d.valid_until >= current_date
          and d.valid_until <= current_date + ${days}::int)::int as expiring
      from contracts.supplier_documents d
      join contracts.suppliers sp on sp.tenant_id = d.tenant_id and sp.id = d.supplier_id
      where d.deleted_at is null and d.status = 'current' and sp.deleted_at is null
        and sp.status = 'active'
        and d.kind = any(string_to_array(${CERTIFICATE_KINDS.join(',')}, ','))`);
    const r = rows[0]!;
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const items: DashboardAlert[] = [];
    if (r.expired > 0) {
      items.push({
        key: 'suppliers.certificates_expired',
        severity: 'critical',
        type: 'Fornecedores',
        title: `${plural(r.expired, 'fornecedor ativo', 'fornecedores ativos')} com certidão vencida`,
        description: 'Atualize as certidões antes de novos pagamentos ou prorrogações.',
        occurredAt: null,
        responsible: null,
        href: '/fornecedores?certidoes=vencidas',
      });
    }
    if (r.expiring > 0) {
      items.push({
        key: 'suppliers.certificates_expiring',
        severity: 'warn',
        type: 'Fornecedores',
        title: `${plural(r.expiring, 'fornecedor tem', 'fornecedores têm')} certidão vencendo em até ${days} dias`,
        description: 'Peça ao fornecedor as certidões atualizadas.',
        occurredAt: null,
        responsible: null,
        href: '/fornecedores?certidoes=a_vencer',
      });
    }
    return { items, covered: ['Certidões vencidas'] };
  }

  private async contractAlerts({
    tx,
    tenant,
    permissions,
  }: ExtensionContext): Promise<{ items: DashboardAlert[]; covered: string[] }> {
    if (!(await moduleEnabled(tx, 'contracts.core')) || !canReadContracts(permissions)) {
      return { items: [], covered: [] };
    }
    const v = await this.access.visibility(tx, tenant);
    const days = await expiryDays(tx);
    const { rows } = await tx.execute<{
      overdue: number;
      expiring: number;
      next_end: string | null;
      no_manager: number;
      drafts: number;
    }>(sql`
      select
        count(*) filter (where c.status = 'active' and c.ends_on < current_date)::int as overdue,
        count(*) filter (where c.status = 'active'
          and c.ends_on between current_date and current_date + ${days}::int)::int as expiring,
        min(c.ends_on) filter (where c.status = 'active' and c.ends_on >= current_date)::text
          as next_end,
        count(*) filter (where c.status in ('active', 'suspended') and not exists (
          select 1 from contracts.contract_designations d
          where d.contract_id = c.id and d.role = 'manager' and d.revoked_at is null
            and (d.ends_on is null or d.ends_on >= current_date)))::int as no_manager,
        count(*) filter (where c.status = 'draft')::int as drafts
      from contracts.contracts c
      where c.deleted_at is null and ${v.where}`);
    const r = rows[0]!;
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const items: DashboardAlert[] = [];
    if (r.overdue > 0) {
      items.push({
        key: 'contracts.overdue',
        severity: 'critical',
        type: 'Contratos',
        title: `${plural(r.overdue, 'contrato vigente', 'contratos vigentes')} com a vigência vencida`,
        description: 'Encerre o contrato ou registre a prorrogação por termo aditivo.',
        occurredAt: null,
        responsible: null,
        href: '/contratos?situacao=active',
      });
    }
    if (r.expiring > 0) {
      items.push({
        key: 'contracts.expiring',
        severity: 'warn',
        type: 'Contratos',
        title: `${plural(r.expiring, 'contrato vence', 'contratos vencem')} em até ${days} dias`,
        description: r.next_end
          ? `O próximo termina em ${r.next_end.split('-').reverse().join('/')}. Avalie prorrogação ou nova contratação.`
          : 'Avalie prorrogação ou nova contratação.',
        occurredAt: null,
        responsible: null,
        href: `/contratos?vencendo=${days}`,
      });
    }
    if (r.no_manager > 0) {
      items.push({
        key: 'contracts.no_manager',
        severity: 'warn',
        type: 'Gestão',
        title: `${plural(r.no_manager, 'contrato', 'contratos')} sem gestor designado`,
        description: 'Todo contrato em execução precisa de gestor (art. 117 da Lei 14.133/2021).',
        occurredAt: null,
        responsible: null,
        href: '/contratos?situacao=active',
      });
    }
    if (r.drafts > 0 && permissions.has('contracts:contract:approve')) {
      items.push({
        key: 'contracts.drafts',
        severity: 'info',
        type: 'Contratos',
        title: `${plural(r.drafts, 'rascunho aguarda', 'rascunhos aguardam')} aprovação`,
        description: 'Contratos registrados pela área de contratos que ainda não estão vigentes.',
        occurredAt: null,
        responsible: null,
        href: '/contratos?situacao=draft',
      });
    }
    return { items, covered: ['Contratos próximos do vencimento'] };
  }

  private async assignments({ tx, tenant }: ExtensionContext): Promise<MyAssignment[] | null> {
    if (!(await moduleEnabled(tx, 'contracts.core'))) return null;
    const { rows } = await tx.execute<{
      contract_id: string;
      number: string;
      object: string;
      status: ContractStatus;
      role: DesignationRole;
      is_substitute: boolean;
      ends_on: string;
      days_to_end: number;
    }>(sql`
      select c.id as contract_id, c.number, c.object, c.status, d.role, d.is_substitute,
        c.ends_on::text as ends_on, (c.ends_on - current_date)::int as days_to_end
      from contracts.contract_designations d
      join contracts.contracts c on c.id = d.contract_id
      where d.membership_id = ${tenant.membershipId} and d.revoked_at is null
        and d.starts_on <= current_date and (d.ends_on is null or d.ends_on >= current_date)
        and c.status in ('draft', 'active', 'suspended') and c.deleted_at is null
      order by c.ends_on
      limit 20`);
    return rows.map((r) => ({
      contractId: r.contract_id,
      number: r.number,
      object: r.object,
      status: r.status,
      role: r.role,
      roleLabel: DESIGNATION_ROLES[r.role] + (r.is_substitute ? ' (substituto)' : ''),
      isSubstitute: r.is_substitute,
      endsOn: r.ends_on,
      daysToEnd: r.days_to_end,
    }));
  }

  private async searchContracts({ tx, tenant }: ExtensionContext, pattern: string, limit: number) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<{
      id: string;
      number: string;
      object: string;
      status: ContractStatus;
      supplier: string;
    }>(sql`
      select c.id, c.number, c.object, c.status, s.name as supplier
      from contracts.contracts c
      join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
      where c.deleted_at is null and ${v.where}
        and (c.number ilike ${pattern} escape '\\' or c.object ilike ${pattern} escape '\\'
          or coalesce(c.process_number, '') ilike ${pattern} escape '\\'
          or s.name ilike ${pattern} escape '\\')
      order by c.starts_on desc
      limit ${limit}`);
    return rows.map((r) => ({
      type: 'contratos',
      id: r.id,
      title: `${r.number} · ${r.object}`,
      subtitle: `${r.supplier} · ${CONTRACT_STATUS[r.status]}`,
      href: `/contratos/${r.id}`,
    }));
  }

  private async searchSuppliers({ tx }: ExtensionContext, pattern: string, limit: number) {
    const { rows } = await tx.execute<{
      id: string;
      name: string;
      person_type: 'pj' | 'pf';
      document: string;
    }>(sql`
      select id, name, person_type, document from contracts.suppliers
      where deleted_at is null
        and (name ilike ${pattern} escape '\\' or coalesce(trade_name, '') ilike ${pattern} escape '\\')
      order by name
      limit ${limit}`);
    return rows.map((r) => ({
      type: 'fornecedores',
      id: r.id,
      title: r.name,
      subtitle: r.person_type === 'pj' ? formatCnpj(r.document) : maskCpf(r.document),
      href: `/fornecedores/${r.id}`,
    }));
  }
}
