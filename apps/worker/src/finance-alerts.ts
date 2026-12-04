import type { PoolClient } from 'pg';
import { EXPIRED, type Recipient, deliver, milestoneFor } from './alerts.js';

/**
 * Alertas do acompanhamento financeiro (módulo contracts.finance), dentro da rotina diária. Os
 * prazos e percentuais vêm da configuração do órgão (`contratos.financeiro`):
 *
 * - nota parada na conferência ou aguardando atesto além do prazo: setor financeiro ou designados;
 * - empenho com saldo abaixo do percentual configurado: setor financeiro;
 * - empenho insuficiente (saldo de empenho do exercício menor que o a liquidar): setor financeiro;
 * - pagamento a vencer (5 dias, hoje) e vencido: setor financeiro;
 * - glosa aguardando análise além do prazo: gestor designado.
 *
 * Cada aviso sai uma vez por marco e pessoa (`contracts.alert_deliveries`).
 */

export interface FinanceAlertSettings {
  invoiceReviewDays: number;
  invoiceAttestDays: number;
  paymentDays: number;
  commitmentLowBalancePct: number;
  glosaAnalysisDays: number;
  queueBasis: 'liquidacao' | 'atesto';
}

export const FINANCE_ALERT_DEFAULTS: FinanceAlertSettings = {
  invoiceReviewDays: 5,
  invoiceAttestDays: 5,
  paymentDays: 30,
  commitmentLowBalancePct: 10,
  glosaAnalysisDays: 10,
  queueBasis: 'liquidacao',
};

export const PAYMENT_MILESTONES = [5];

const int = (v: unknown, min: number, max: number, fallback: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : fallback;

export async function readFinanceAlertSettings(client: PoolClient): Promise<FinanceAlertSettings> {
  const { rows } = await client.query<{ value: Record<string, unknown> | null }>(
    `select value from core.tenant_settings where key = 'contratos.financeiro'`,
  );
  const v = rows[0]?.value ?? {};
  const d = FINANCE_ALERT_DEFAULTS;
  return {
    invoiceReviewDays: int(v.invoiceReviewDays, 1, 180, d.invoiceReviewDays),
    invoiceAttestDays: int(v.invoiceAttestDays, 1, 180, d.invoiceAttestDays),
    paymentDays: int(v.paymentDays, 1, 365, d.paymentDays),
    commitmentLowBalancePct: int(v.commitmentLowBalancePct, 1, 90, d.commitmentLowBalancePct),
    glosaAnalysisDays: int(v.glosaAnalysisDays, 1, 180, d.glosaAnalysisDays),
    queueBasis: v.queueBasis === 'atesto' ? 'atesto' : 'liquidacao',
  };
}

const formatDate = (iso: string) => iso.split('-').reverse().join('/');
const brl = (v: string) => {
  const [int = '0', frac = ''] = v.replace('-', '').split('.');
  return `${v.startsWith('-') ? '-' : ''}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${(frac + '00').slice(0, 2)}`;
};

export function paymentDueText(
  l: { document: string; contract: string; dueOn: string; toPay: string },
  days: number,
) {
  const title =
    days < 0
      ? `Pagamento vencido desde ${formatDate(l.dueOn)}: liquidação ${l.document} (contrato ${l.contract})`
      : days === 0
        ? `Pagamento vence hoje: liquidação ${l.document} (contrato ${l.contract})`
        : `Pagamento vence em ${days} dias (${formatDate(l.dueOn)}): liquidação ${l.document} (contrato ${l.contract})`;
  return {
    title,
    body: `Saldo a pagar de ${brl(l.toPay)}. Registre a ordem bancária respeitando a ordem cronológica, ou justifique a quebra.`,
  };
}

/** Quem tem a permissão com alcance sobre a entidade/unidade do contrato. */
export async function inScope(
  client: PoolClient,
  permission: string,
  today: string,
  organizationId: string,
  unitId: string | null,
): Promise<Recipient[]> {
  const { rows } = await client.query<Recipient>(
    `select distinct u.id as user_id, u.email
     from core.memberships m join core.users u on u.id = m.user_id
     where m.status = 'active' and exists (
       select 1 from core.user_roles ur
       join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
       join core.permissions p on p.id = rp.permission_id
       where ur.membership_id = m.id and p.code = $1
         and (ur.valid_from is null or ur.valid_from <= $2::date)
         and (ur.valid_until is null or ur.valid_until >= $2::date)
         and (
           (ur.organization_id is null and ur.organizational_unit_id is null)
           or (ur.organizational_unit_id is null and ur.organization_id = $3::uuid)
           or (ur.organizational_unit_id is not null and $4::uuid is not null and (
             ur.organizational_unit_id = $4::uuid
             or (ur.include_subunits and $4::uuid in (select core.unit_subtree(ur.organizational_unit_id)))
           ))
         ))`,
    [permission, today, organizationId, unitId],
  );
  return rows;
}

export async function designated(
  client: PoolClient,
  contractId: string,
  today: string,
  roles: string[] | null,
): Promise<Recipient[]> {
  const { rows } = await client.query<Recipient>(
    `select distinct u.id as user_id, u.email
     from contracts.contract_designations d
     join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
     join core.users u on u.id = m.user_id
     where d.contract_id = $1 and d.revoked_at is null and d.starts_on <= $2::date
       and (d.ends_on is null or d.ends_on >= $2::date) and m.status = 'active'
       and ($3::text[] is null or d.role = any($3::text[]))`,
    [contractId, today, roles],
  );
  return rows;
}

const FINANCE_OFFICE = 'contracts:invoice:create';

export async function runFinanceAlerts(
  client: PoolClient,
  tenantId: string,
  today: string,
  opts: { email: boolean; appUrl: string },
): Promise<{ notifications: number; emails: number }> {
  const out = { notifications: 0, emails: 0 };
  const s = await readFinanceAlertSettings(client);
  const send = async (
    recipients: Recipient[],
    a: Omit<Parameters<typeof deliver>[2], 'recipient' | 'email' | 'appUrl'>,
  ) => {
    for (const recipient of new Map(recipients.map((r) => [r.user_id, r])).values()) {
      const r = await deliver(client, tenantId, {
        ...a,
        recipient,
        email: opts.email,
        appUrl: opts.appUrl,
      });
      if (r.delivered) out.notifications += 1;
      if (r.emailed) out.emails += 1;
    }
  };

  // ------------------------------------------------------------ notas paradas
  const invoices = await client.query<{
    id: string;
    number: string;
    status: string;
    contract_id: string;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
    since: string;
  }>(
    `select i.id, i.number, i.status, i.contract_id, c.number as contract, c.organization_id,
       c.managing_unit_id,
       case when i.status = 'aguardando_atesto' then i.updated_at::date else i.received_on end::text
         as since
     from contracts.invoices i
     join contracts.contracts c on c.id = i.contract_id
     where c.deleted_at is null and (
       (i.status in ('recebida', 'em_conferencia') and i.received_on + $2::int < $1::date)
       or (i.status = 'aguardando_atesto' and i.updated_at::date + $3::int < $1::date))`,
    [today, s.invoiceReviewDays, s.invoiceAttestDays],
  );
  for (const i of invoices.rows) {
    const attest = i.status === 'aguardando_atesto';
    const recipients = attest
      ? await designated(client, i.contract_id, today, null)
      : await inScope(client, FINANCE_OFFICE, today, i.organization_id, i.managing_unit_id);
    await send(recipients, {
      kind: 'invoice_pending',
      entityId: i.id,
      milestone: attest ? 2 : 1,
      type: attest ? 'financeiro.nota_aguardando_atesto' : 'financeiro.nota_aguardando_conferencia',
      title: attest
        ? `Nota ${i.number} (contrato ${i.contract}) aguarda atesto desde ${formatDate(i.since)}`
        : `Nota ${i.number} (contrato ${i.contract}) aguarda conferência desde ${formatDate(i.since)}`,
      body: attest
        ? 'Ateste ou devolva a nota com a sua manifestação. O pagamento depende do atesto.'
        : 'Confira a nota e encaminhe para atesto, peça correção ou rejeite com motivo.',
      href: `/financeiro/notas/${i.id}`,
    });
  }

  // ------------------------------------------------------------ empenhos com saldo baixo
  const low = await client.query<{
    id: string;
    number: string;
    year: number;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
    available: string;
  }>(
    `select e.id, e.number, e.year, c.number as contract, c.organization_id, c.managing_unit_id,
       b.available_amount::text as available
     from contracts.commitments e
     join contracts.commitment_balances b on b.commitment_id = e.id
     join contracts.contracts c on c.id = e.contract_id
     where c.deleted_at is null and c.status in ('active', 'suspended')
       and b.balance_status = 'ativo' and b.committed_amount > 0
       and b.available_amount * 100 < b.committed_amount * $1::int`,
    [s.commitmentLowBalancePct],
  );
  for (const e of low.rows) {
    await send(
      await inScope(client, FINANCE_OFFICE, today, e.organization_id, e.managing_unit_id),
      {
        kind: 'commitment_low_balance',
        entityId: e.id,
        milestone: s.commitmentLowBalancePct,
        type: 'financeiro.empenho_saldo_baixo',
        title: `Empenho ${e.number}/${e.year} (contrato ${e.contract}) com saldo abaixo de ${s.commitmentLowBalancePct}%`,
        body: `Saldo disponível de ${brl(e.available)}. Avalie o reforço antes das próximas liquidações.`,
        href: `/financeiro/empenhos/${e.id}`,
      },
    );
  }

  // ------------------------------------------------------------ empenho insuficiente
  const year = Number(today.slice(0, 4));
  const insufficient = await client.query<{
    id: string;
    number: string;
    organization_id: string;
    managing_unit_id: string | null;
    to_liquidate: string;
    available: string;
  }>(
    `select c.id, c.number, c.organization_id, c.managing_unit_id,
       b.to_liquidate_amount::text as to_liquidate,
       coalesce((select sum(cb.available_amount) from contracts.commitments e
                 join contracts.commitment_balances cb on cb.commitment_id = e.id
                 where e.contract_id = c.id and e.year = $1), 0)::numeric(18, 2)::text as available
     from contracts.contracts c
     join contracts.contract_financial_balances b on b.contract_id = c.id
     where c.deleted_at is null and c.status in ('active', 'suspended')
       and b.to_liquidate_amount > 0
       and coalesce((select sum(cb.available_amount) from contracts.commitments e
                     join contracts.commitment_balances cb on cb.commitment_id = e.id
                     where e.contract_id = c.id and e.year = $1), 0) < b.to_liquidate_amount`,
    [year],
  );
  for (const c of insufficient.rows) {
    await send(
      await inScope(client, FINANCE_OFFICE, today, c.organization_id, c.managing_unit_id),
      {
        kind: 'commitment_insufficient',
        entityId: c.id,
        milestone: year,
        type: 'financeiro.empenho_insuficiente',
        title: `Contrato ${c.number}: empenho de ${year} insuficiente para o atestado a liquidar`,
        body: `A liquidar ${brl(c.to_liquidate)}; saldo de empenho do exercício ${brl(c.available)}. Providencie reforço ou novo empenho.`,
        href: `/contratos/${c.id}/financeiro`,
      },
    );
  }

  // ------------------------------------------------------------ pagamentos a vencer e vencidos
  const due = await client.query<{
    id: string;
    document: string;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
    due_on: string;
    days: number;
    to_pay: string;
  }>(
    `select l.id, l.document_number as document, c.number as contract, c.organization_id,
       c.managing_unit_id, d.due_on::text as due_on, (d.due_on - $1::date)::int as days,
       b.to_pay_amount::text as to_pay
     from contracts.liquidations l
     join contracts.liquidation_balances b on b.liquidation_id = l.id
     join contracts.invoices i on i.id = l.invoice_id
     join contracts.contracts c on c.id = l.contract_id
     cross join lateral (
       select (case when $3 = 'atesto' then coalesce(i.attested_at::date, l.liquidated_on)
                    else l.liquidated_on end) + $2::int as due_on
     ) d
     where l.status = 'registrada' and b.to_pay_amount > 0 and c.deleted_at is null
       and d.due_on - $1::date <= $4`,
    [today, s.paymentDays, s.queueBasis, Math.max(...PAYMENT_MILESTONES)],
  );
  for (const l of due.rows) {
    const milestone = milestoneFor(l.days, PAYMENT_MILESTONES);
    if (milestone === null) continue;
    await send(
      await inScope(
        client,
        'contracts:payment:create',
        today,
        l.organization_id,
        l.managing_unit_id,
      ),
      {
        kind: 'payment_due',
        entityId: l.id,
        milestone,
        type:
          milestone === EXPIRED ? 'financeiro.pagamento_vencido' : 'financeiro.pagamento_a_vencer',
        ...paymentDueText(
          { document: l.document, contract: l.contract, dueOn: l.due_on, toPay: l.to_pay },
          l.days,
        ),
        href: `/financeiro/liquidacoes/${l.id}`,
      },
    );
  }

  // ------------------------------------------------------------ glosas aguardando análise
  const glosas = await client.query<{
    id: string;
    number: number;
    year: number;
    contract_id: string;
    contract: string;
    since: string;
  }>(
    `select g.id, g.number, g.year, g.contract_id, c.number as contract,
       g.created_at::date::text as since
     from contracts.glosas g
     join contracts.contracts c on c.id = g.contract_id
     where c.deleted_at is null and g.status in ('proposta', 'em_analise')
       and g.created_at::date + $2::int < $1::date`,
    [today, s.glosaAnalysisDays],
  );
  for (const g of glosas.rows) {
    await send(await designated(client, g.contract_id, today, ['manager']), {
      kind: 'glosa_pending',
      entityId: g.id,
      milestone: 1,
      type: 'financeiro.glosa_aguardando_analise',
      title: `Glosa ${g.number}/${g.year} (contrato ${g.contract}) aguarda decisão desde ${formatDate(g.since)}`,
      body: 'Analise a proposta e decida com fundamentação. A glosa só reduz o valor a pagar depois de efetivada.',
      href: `/financeiro/glosas/${g.id}`,
    });
  }

  return out;
}
