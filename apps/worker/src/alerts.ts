import type { Pool, PoolClient } from 'pg';
import { type AttentionSyncResult, syncAttentionPoints } from './attention.js';
import { runChangeAlerts } from './change-alerts.js';
import { runDocumentAlerts } from './document-alerts.js';
import { runWorkflowAlerts } from './workflow-alerts.js';
import { runFinanceAlerts } from './finance-alerts.js';
import { runInspectionAlerts } from './inspection-alerts.js';
import { runLimitAlerts } from './limit-alerts.js';
import { runPriceRegistrationAlerts } from './pr-alerts.js';
import { runPortalAlerts } from './portal-alerts.js';

/**
 * Rotina diária de alertas do NexContratos (módulo contracts.alerts).
 *
 * - Vigência: contratos vigentes ou suspensos que chegam a cada marco (padrão 90, 60, 30, 15 e
 *   7 dias, mais "vence hoje") e os que passaram do fim sem registro de prorrogação. O sistema
 *   nunca presume prorrogação: o alerta pede que se registre o termo aditivo ou se encerre.
 * - Certidões: certidões vigentes de fornecedores com contrato em execução que vencem em 15 ou 7
 *   dias, hoje, ou que venceram.
 *
 * - Atas de registro de preços (ver pr-alerts.ts): vigência, prazo das adesões, etapas, limite
 *   das adesões, certidões de fornecedores registrados e contratos decorrentes divergentes.
 *
 * - Fiscalização (módulo contracts.inspection, ver inspection-alerts.ts): inspeções próximas e
 *   atrasadas, providências a vencer e vencidas e prazos de resposta esgotados.
 *
 * Cada aviso sai uma única vez por marco e por pessoa (`contracts.alert_deliveries`), então a
 * rotina pode rodar de novo no mesmo dia, ou depois de uma falha, sem duplicar nada.
 * Destinatários: gestores e fiscais com designação vigente e quem gerencia contratos (ou
 * documentos de fornecedores) com alcance sobre a entidade ou unidade do contrato.
 */

export const DEFAULT_CONTRACT_MILESTONES = [90, 60, 30, 15, 7];
export const DEFAULT_CERTIFICATE_MILESTONES = [15, 7];
/** Marco gravado para "já venceu". */
export const EXPIRED = -1;

const CERTIFICATE_KINDS = ['cnd_federal', 'cnd_estadual', 'cnd_municipal', 'cndt', 'crf_fgts'];
const CERTIFICATE_LABELS: Record<string, string> = {
  cnd_federal: 'CND federal',
  cnd_estadual: 'CND estadual',
  cnd_municipal: 'CND municipal',
  cndt: 'CNDT',
  crf_fgts: 'CRF do FGTS',
};

export interface AlertSettings {
  contractMilestones: number[];
  certificateMilestones: number[];
  email: boolean;
}

export interface TenantAlertResult {
  tenantId: string;
  skipped?: 'module_disabled';
  notifications: number;
  emails: number;
  /** Chaves de idempotência vencidas apagadas na limpeza diária. */
  purgedIdempotencyKeys?: number;
  /** Adesões a atas de registro de preços expiradas na rotina diária. */
  expiredAccessions?: number;
  /** Pontos de atenção abertos, atualizados e encerrados (módulo contracts.risks). */
  attention?: AttentionSyncResult;
}

export interface AlertRunResult {
  tenants: number;
  notifications: number;
  emails: number;
  failures: { tenantId: string; error: string }[];
}

/**
 * Marco atingido para `days` dias até o fim: o menor marco que ainda é maior ou igual a `days`.
 * Fora de todos os marcos, `null`. Vencido, `EXPIRED`.
 */
export function milestoneFor(days: number, milestones: number[]): number | null {
  if (days < 0) return EXPIRED;
  const sorted = [...new Set([0, ...milestones])].sort((a, b) => a - b);
  return sorted.find((m) => days <= m) ?? null;
}

/** Lê os marcos configurados pelo órgão, descartando valores inválidos. */
export function parseMilestones(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) return fallback;
  const ok = value.filter((v): v is number => Number.isInteger(v) && v > 0 && v <= 365);
  return ok.length ? [...new Set(ok)] : fallback;
}

const formatDate = (iso: string) => iso.split('-').reverse().join('/');

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function contractAlertText(c: { number: string; endsOn: string }, days: number) {
  const end = formatDate(c.endsOn);
  if (days < 0) {
    return {
      title: `Contrato ${c.number} com vigência encerrada em ${end}`,
      body:
        'Não há prorrogação registrada. Registre o termo aditivo de prorrogação, se houver, ' +
        'ou encerre o contrato.',
    };
  }
  if (days === 0) {
    return {
      title: `Contrato ${c.number} vence hoje (${end})`,
      body: 'Se houver prorrogação, registre o termo aditivo. O sistema não presume prorrogação.',
    };
  }
  return {
    title: `Contrato ${c.number} vence em ${plural(days, 'dia', 'dias')} (${end})`,
    body: 'Avalie a prorrogação ou uma nova contratação a tempo. O sistema não presume prorrogação.',
  };
}

export function certificateAlertText(
  d: { kind: string; supplier: string; validUntil: string },
  days: number,
) {
  const label = CERTIFICATE_LABELS[d.kind] ?? 'Certidão';
  const until = formatDate(d.validUntil);
  const title =
    days < 0
      ? `${label} de ${d.supplier} venceu em ${until}`
      : days === 0
        ? `${label} de ${d.supplier} vence hoje`
        : `${label} de ${d.supplier} vence em ${plural(days, 'dia', 'dias')} (${until})`;
  return {
    title,
    body: 'Peça ao fornecedor a certidão atualizada e anexe ao cadastro antes do próximo pagamento.',
  };
}

export interface Recipient {
  user_id: string;
  email: string;
}

/** Quem gerencia com alcance sobre a entidade/unidade (mesma regra de escopo da API). */
const MANAGER_IN_SCOPE = `
  exists (
    select 1 from core.user_roles ur
    join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
    join core.permissions p on p.id = rp.permission_id
    where ur.membership_id = m.id and p.code = $2
      and (ur.valid_from is null or ur.valid_from <= $3::date)
      and (ur.valid_until is null or ur.valid_until >= $3::date)
      and (
        (ur.organization_id is null and ur.organizational_unit_id is null)
        or (ur.organizational_unit_id is null and ur.organization_id = $4::uuid)
        or (ur.organizational_unit_id is not null and $5::uuid is not null and (
          ur.organizational_unit_id = $5::uuid
          or (ur.include_subunits and $5::uuid in (select core.unit_subtree(ur.organizational_unit_id)))
        ))
      )
  )`;

const DESIGNATED = (contractFilter: string) => `
  exists (
    select 1 from contracts.contract_designations d
    where ${contractFilter} and d.membership_id = m.id and d.revoked_at is null
      and d.starts_on <= $3::date and (d.ends_on is null or d.ends_on >= $3::date)
  )`;

export async function contractRecipients(
  client: PoolClient,
  c: { id: string; organization_id: string; managing_unit_id: string | null },
  today: string,
): Promise<Recipient[]> {
  const { rows } = await client.query<Recipient>(
    `select distinct u.id as user_id, u.email
     from core.memberships m join core.users u on u.id = m.user_id
     where m.status = 'active'
       and (${DESIGNATED('d.contract_id = $1')} or ${MANAGER_IN_SCOPE})`,
    [c.id, 'contracts:contract:update', today, c.organization_id, c.managing_unit_id],
  );
  return rows;
}

async function certificateRecipients(
  client: PoolClient,
  supplierId: string,
  today: string,
): Promise<Recipient[]> {
  // Gestores e fiscais dos contratos em execução do fornecedor + quem cuida dos documentos de
  // fornecedores com alcance sobre o órgão inteiro (o cadastro de fornecedores não tem unidade).
  const { rows } = await client.query<Recipient>(
    `select distinct u.id as user_id, u.email
     from core.memberships m join core.users u on u.id = m.user_id
     where m.status = 'active'
       and (${DESIGNATED(`d.contract_id in (
              select c.id from contracts.contracts c
              where c.supplier_id = $1 and c.status in ('active', 'suspended')
                and c.deleted_at is null)`)}
         or ${MANAGER_IN_SCOPE})`,
    [supplierId, 'contracts:supplier_document:manage', today, null, null],
  );
  return rows;
}

export async function readSettings(client: PoolClient): Promise<AlertSettings> {
  const { rows } = await client.query<{ key: string; value: unknown }>(
    `select key, value from core.tenant_settings
     where key in ('contratos.alertas.dias_vencimento', 'contratos.alertas.dias_certidoes',
                   'contratos.alertas.email')`,
  );
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  return {
    contractMilestones: parseMilestones(
      get('contratos.alertas.dias_vencimento'),
      DEFAULT_CONTRACT_MILESTONES,
    ),
    certificateMilestones: parseMilestones(
      get('contratos.alertas.dias_certidoes'),
      DEFAULT_CERTIFICATE_MILESTONES,
    ),
    email: get('contratos.alertas.email') !== false,
  };
}

/**
 * Registra o aviso (uma vez por marco e pessoa) e, se for a primeira vez, grava a notificação
 * interna e pede o e-mail pelo outbox. Devolve se entregou agora.
 */
export async function deliver(
  client: PoolClient,
  tenantId: string,
  a: {
    kind:
      | 'contract_expiry'
      | 'supplier_certificate'
      | 'inspection_upcoming'
      | 'inspection_overdue'
      | 'corrective_action_due'
      | 'communication_response_due'
      | 'critical_occurrence'
      | 'invoice_pending'
      | 'commitment_low_balance'
      | 'commitment_insufficient'
      | 'payment_due'
      | 'glosa_pending'
      | 'change_step_overdue'
      | 'change_returned'
      | 'instrument_unsigned'
      | 'instrument_publication'
      | 'readjustment_due'
      | 'repactuation_due'
      | 'term_limit'
      | 'rebalancing_before_end'
      | 'unformalized_change'
      | 'pr_expiry'
      | 'pr_accession_deadline'
      | 'pr_step_overdue'
      | 'pr_accession_limit'
      | 'pr_supplier_certificate'
      | 'pr_contract_mismatch'
      | 'document_expiry'
      | 'workflow_task_overdue'
      | 'workflow_escalation'
      | 'plan_limit_users'
      | 'plan_limit_storage_bytes'
      | 'plan_limit_ai_monthly_cents'
      | 'contractor_request_overdue';
    entityId: string;
    milestone: number;
    recipient: Recipient;
    type: string;
    title: string;
    body: string;
    href: string;
    email: boolean;
    appUrl: string;
  },
): Promise<{ delivered: boolean; emailed: boolean }> {
  const once = await client.query(
    `insert into contracts.alert_deliveries (tenant_id, alert_kind, entity_id, milestone, user_id)
     values ($1, $2, $3, $4, $5)
     on conflict (tenant_id, alert_kind, entity_id, milestone, user_id) do nothing
     returning id`,
    [tenantId, a.kind, a.entityId, a.milestone, a.recipient.user_id],
  );
  if (once.rowCount !== 1) return { delivered: false, emailed: false };
  await client.query(
    `insert into core.notifications (tenant_id, user_id, type, title, body, payload, channel)
     values ($1, $2, $3, $4, $5, $6::jsonb, 'in_app')`,
    [
      tenantId,
      a.recipient.user_id,
      a.type,
      a.title,
      a.body,
      JSON.stringify({ href: a.href, milestone: a.milestone }),
    ],
  );
  if (!a.email) return { delivered: true, emailed: false };
  // Preferência da pessoa por categoria (fase 13, entrega 6): sem escolha gravada, o e-mail vale.
  const refused = await client.query(
    `select 1 from core.notification_preferences
     where user_id = $1 and category = $2 and not email`,
    [a.recipient.user_id, a.type.split('.')[0]],
  );
  if (refused.rowCount) return { delivered: true, emailed: false };
  await client.query(
    `insert into core.outbox_events (tenant_id, event_type, payload, correlation_id)
     values ($1, 'core.notification.email_requested', $2::jsonb, $3)`,
    [
      tenantId,
      JSON.stringify({
        to: a.recipient.email,
        subject: a.title.slice(0, 200),
        text: `${a.title}\n\n${a.body}\n\nAcesse o NexContratos para ver os detalhes: ${a.appUrl}${a.href}`,
      }),
      `alertas:${a.kind}:${a.entityId}:${a.milestone}`,
    ],
  );
  return { delivered: true, emailed: true };
}

/** Roda os alertas de um órgão numa transação com o contexto dele (RLS forçada). */
export interface AlertRunOptions {
  now?: Date;
  /** Endereço do NexContratos para os links dos e-mails. */
  appUrl?: string;
  /** E-mail de aviso do portal ligado (`PORTAL_EMAIL_ENABLED`) e endereço do portal. */
  portalEmail?: boolean;
  portalUrl?: string;
}

export async function runTenantAlerts(
  pool: Pick<Pool, 'connect'>,
  tenantId: string,
  opts: AlertRunOptions = {},
): Promise<TenantAlertResult> {
  const now = opts.now ?? new Date();
  const appUrl = (opts.appUrl ?? 'http://localhost:3000').replace(/\/+$/, '');
  const client = await pool.connect();
  const result: TenantAlertResult = { tenantId, notifications: 0, emails: 0 };
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
    // Limpeza diária das chaves de idempotência vencidas (guardadas por 24 horas).
    const purged = await client.query(
      'delete from contracts.idempotency_keys where expires_at <= $1::timestamptz',
      [now.toISOString()],
    );
    result.purgedIdempotencyKeys = purged.rowCount ?? 0;
    const mod = await client.query<{
      alerts: boolean;
      inspection: boolean;
      finance: boolean;
      amendments: boolean;
      price_registration: boolean;
      documents: boolean;
      workflows: boolean;
      risks: boolean;
      portal: boolean;
    }>(
      `select core.module_enabled('contracts.alerts') as alerts,
         core.module_enabled('contracts.inspection') as inspection,
         core.module_enabled('contracts.finance') as finance,
         core.module_enabled('contracts.amendments') as amendments,
         core.module_enabled('contracts.price_registration') as price_registration,
         core.module_enabled('contracts.documents') as documents,
         core.module_enabled('contracts.workflows') as workflows,
         core.module_enabled('contracts.risks') as risks,
         core.module_enabled('contracts.supplier_portal') as portal`,
    );
    const modules = mod.rows[0];
    // Atas de registro de preços: adesão autorizada com prazo vencido expira e libera a reserva
    // (Decreto 11.462/2023, art. 31, § 2º). Roda mesmo sem o módulo de alertas.
    if (modules?.price_registration) {
      const expired = await client.query<{ n: number }>(
        `select contracts.expire_price_registration_accessions($1::uuid,
           (($2::timestamptz) at time zone coalesce(
             (select timezone from core.tenants where id = $1), 'America/Sao_Paulo'))::date) as n`,
        [tenantId, now.toISOString()],
      );
      result.expiredAccessions = expired.rows[0]?.n ?? 0;
    }
    // Plano (fase 14): grava o consumo do mês e avisa a administração do órgão a 80% e 100% dos
    // limites contratados, com qualquer plano.
    {
      const settings = await readSettings(client);
      const tz = await client.query<{ today: string }>(
        `select (($1::timestamptz) at time zone coalesce(
                   (select timezone from core.tenants where id = $2), 'America/Sao_Paulo'))::date::text
                as today`,
        [now.toISOString(), tenantId],
      );
      // Consumo do mês (usuários, contratos, arquivos, armazenamento e IA) para o painel.
      await client.query('select core.record_usage($1, $2::date)', [tenantId, tz.rows[0]!.today]);
      const r = await runLimitAlerts(client, tenantId, tz.rows[0]!.today, {
        email: settings.email,
        appUrl,
      });
      result.notifications += r.notifications;
      result.emails += r.emails;
    }
    // Portal do Contratado (fase 13): prazos para a contratada e prazo dela vencido para a equipe.
    if (modules?.portal) {
      const settings = await readSettings(client);
      const tz = await client.query<{ today: string }>(
        `select (($1::timestamptz) at time zone coalesce(
                   (select timezone from core.tenants where id = $2), 'America/Sao_Paulo'))::date::text
                as today`,
        [now.toISOString(), tenantId],
      );
      const r = await runPortalAlerts(client, tenantId, tz.rows[0]!.today, {
        email: settings.email,
        portalEmail: opts.portalEmail ?? false,
        portalUrl: opts.portalUrl,
        appUrl,
      });
      result.notifications += r.notifications;
      result.emails += r.emails;
    }
    if (modules?.alerts !== true && modules?.inspection !== true && modules?.finance !== true) {
      await client.query('commit');
      return { ...result, skipped: 'module_disabled' };
    }
    const settings = await readSettings(client);
    // "Hoje" no fuso do órgão.
    const tz = await client.query<{ today: string }>(
      `select (($1::timestamptz) at time zone coalesce(
                 (select timezone from core.tenants where id = $2), 'America/Sao_Paulo'))::date::text
              as today`,
      [now.toISOString(), tenantId],
    );
    const today = tz.rows[0]!.today;

    const count = (r: { delivered: boolean; emailed: boolean }) => {
      if (r.delivered) result.notifications += 1;
      if (r.emailed) result.emails += 1;
    };

    if (modules.inspection) {
      const r = await runInspectionAlerts(client, tenantId, today, {
        email: settings.email,
        appUrl,
      });
      result.notifications += r.notifications;
      result.emails += r.emails;
    }
    if (modules.finance) {
      const r = await runFinanceAlerts(client, tenantId, today, {
        email: settings.email,
        appUrl,
      });
      result.notifications += r.notifications;
      result.emails += r.emails;
    }
    // Alertas das alterações: parte do módulo de alertas, para órgãos com o módulo de aditivos.
    if (modules.alerts && modules.amendments) {
      const r = await runChangeAlerts(client, tenantId, today, {
        email: settings.email,
        appUrl,
      });
      result.notifications += r.notifications;
      result.emails += r.emails;
    }
    // Alertas das atas de registro de preços: parte do módulo de alertas.
    if (modules.alerts && modules.price_registration) {
      const r = await runPriceRegistrationAlerts(client, tenantId, today, {
        email: settings.email,
        appUrl,
        contractMilestones: settings.contractMilestones,
      });
      result.notifications += r.notifications;
      result.emails += r.emails;
    }
    // Pontos de atenção (fase 12): não dependem do módulo de alertas nem do NexMind AI.
    if (modules.risks) {
      result.attention = await syncAttentionPoints(client, tenantId, today, {
        inspection: modules.inspection,
        finance: modules.finance,
        amendments: modules.amendments,
      });
    }
    if (!modules.alerts) {
      await client.query('commit');
      return result;
    }
    // Prazos e escalonamento do fluxo genérico (fase 10).
    if (modules.workflows) {
      const r = await runWorkflowAlerts(client, tenantId, today, {
        email: settings.email,
        appUrl,
      });
      result.notifications += r.notifications;
      result.emails += r.emails;
    }
    // Validade dos documentos do índice (fase 10), para órgãos com a gestão documental.
    if (modules.documents) {
      const r = await runDocumentAlerts(client, tenantId, today, {
        email: settings.email,
        appUrl,
      });
      result.notifications += r.notifications;
      result.emails += r.emails;
    }

    // ---------------------------------------------------------------- vigência
    const maxContract = Math.max(0, ...settings.contractMilestones);
    const contracts = await client.query<{
      id: string;
      number: string;
      ends_on: string;
      days: number;
      organization_id: string;
      managing_unit_id: string | null;
    }>(
      `select c.id, c.number, c.ends_on::text as ends_on, (c.ends_on - $1::date)::int as days,
         c.organization_id, c.managing_unit_id
       from contracts.contracts c
       where c.deleted_at is null and c.status in ('active', 'suspended')
         and c.ends_on is not null and c.ends_on - $1::date <= $2
       order by c.ends_on`,
      [today, maxContract],
    );
    for (const c of contracts.rows) {
      const milestone = milestoneFor(c.days, settings.contractMilestones);
      if (milestone === null) continue;
      const text = contractAlertText({ number: c.number, endsOn: c.ends_on }, c.days);
      for (const recipient of await contractRecipients(client, c, today)) {
        count(
          await deliver(client, tenantId, {
            kind: 'contract_expiry',
            entityId: c.id,
            milestone,
            recipient,
            type: c.days < 0 ? 'contratos.vigencia_encerrada' : 'contratos.vencimento',
            ...text,
            href: `/contratos/${c.id}`,
            email: settings.email,
            appUrl,
          }),
        );
      }
    }

    // ---------------------------------------------------------------- certidões
    const maxCertificate = Math.max(0, ...settings.certificateMilestones);
    const certificates = await client.query<{
      id: string;
      kind: string;
      supplier_id: string;
      supplier: string;
      valid_until: string;
      days: number;
    }>(
      `select sd.id, sd.kind, sd.supplier_id, s.name as supplier,
         sd.valid_until::text as valid_until, (sd.valid_until - $1::date)::int as days
       from contracts.supplier_documents sd
       join contracts.suppliers s on s.id = sd.supplier_id
       where sd.deleted_at is null and sd.status = 'current' and sd.kind = any($3::text[])
         and sd.valid_until is not null and sd.valid_until - $1::date <= $2
         and exists (select 1 from contracts.contracts c
                     where c.supplier_id = sd.supplier_id and c.deleted_at is null
                       and c.status in ('active', 'suspended'))
       order by sd.valid_until`,
      [today, maxCertificate, CERTIFICATE_KINDS],
    );
    for (const d of certificates.rows) {
      const milestone = milestoneFor(d.days, settings.certificateMilestones);
      if (milestone === null) continue;
      const text = certificateAlertText(
        { kind: d.kind, supplier: d.supplier, validUntil: d.valid_until },
        d.days,
      );
      for (const recipient of await certificateRecipients(client, d.supplier_id, today)) {
        count(
          await deliver(client, tenantId, {
            kind: 'supplier_certificate',
            entityId: d.id,
            milestone,
            recipient,
            type: 'contratos.certidao_vencimento',
            ...text,
            href: `/fornecedores/${d.supplier_id}`,
            email: settings.email,
            appUrl,
          }),
        );
      }
    }

    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Roda os alertas de todos os órgãos ativos; a falha de um não impede os demais. */
export async function runDailyAlerts(
  pool: Pick<Pool, 'connect' | 'query'>,
  opts: AlertRunOptions = {},
): Promise<AlertRunResult> {
  const { rows } = await pool.query<{ id: string }>('select contracts.alert_tenants() as id');
  const out: AlertRunResult = { tenants: 0, notifications: 0, emails: 0, failures: [] };
  for (const { id } of rows) {
    try {
      const r = await runTenantAlerts(pool, id, opts);
      if (!r.skipped) out.tenants += 1;
      out.notifications += r.notifications;
      out.emails += r.emails;
    } catch (error) {
      out.failures.push({ tenantId: id, error: (error as Error).message });
    }
  }
  return out;
}
