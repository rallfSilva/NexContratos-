import type { PoolClient } from 'pg';
import { EXPIRED, type Recipient, deliver, milestoneFor } from './alerts.js';
import { inScope } from './finance-alerts.js';

/**
 * Alertas das atas de registro de preços (módulo contracts.price_registration, com o módulo de
 * alertas), dentro da rotina diária:
 *
 * - vigência da ata nos marcos configurados para contratos (padrão 90, 60, 30, 15 e 7 dias, hoje
 *   e vencida sem encerramento);
 * - adesão autorizada perto do prazo para contratar (15 e 7 dias e no dia) com reserva sem uso;
 * - etapa de procedimento além do prazo;
 * - item perto do limite total das adesões (80% e 100% do limite);
 * - certidão vencida ou a vencer em 7 dias de fornecedor registrado em ata vigente;
 * - contrato decorrente assinado depois do fim da ata ou com preço acima do registrado.
 *
 * Cada aviso sai uma vez por marco e pessoa (`contracts.alert_deliveries`).
 */

const PR_UPDATE = 'contracts:price_registration:update';
const PR_REQUEST_CREATE = 'contracts:pr_request:create';
const PR_REQUEST_DECIDE = 'contracts:pr_request:decide';
const CONTRACT_UPDATE = 'contracts:contract:update';

export const ACCESSION_DEADLINE_MILESTONES = [15, 7];
export const ACCESSION_LIMIT_MARKS = [80, 100];
const CERTIFICATE_DAYS = 7;
const CERTIFICATE_KINDS = ['cnd_federal', 'cnd_estadual', 'cnd_municipal', 'cndt', 'crf_fgts'];

const STEP_LABELS: Record<string, string> = {
  registro: 'registro',
  analise_documental: 'análise documental',
  consulta_gerenciador: 'consulta ao gerenciador',
  aceite_fornecedor: 'aceite do fornecedor',
  concordancia_orgao: 'concordância do órgão',
  negociacao: 'negociação',
  notificacao_defesa: 'notificação e defesa',
  analise_juridica: 'análise jurídica',
  decisao: 'decisão',
  publicacao: 'publicação',
  encerramento: 'encerramento',
};

const TRACK_LABELS: Record<string, string> = {
  adesao_recebida: 'Adesão',
  adesao_solicitada: 'Adesão',
  remanejamento: 'Remanejamento',
  revisao_preco: 'Revisão de preço',
  cancelamento: 'Cancelamento',
};

const formatDate = (iso: string) => iso.split('-').reverse().join('/');
const dateMark = (iso: string) => Number(iso.replace(/-/g, ''));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function ataExpiryText(a: { code: string; endsOn: string }, days: number) {
  const end = formatDate(a.endsOn);
  if (days < 0) {
    return {
      title: `Ata ${a.code} com vigência encerrada em ${end}`,
      body: 'Registre a prorrogação, se houver, ou encerre a ata. Contratos decorrentes não podem ser assinados depois do fim da vigência.',
    };
  }
  return {
    title:
      days === 0
        ? `Ata ${a.code} vence hoje (${end})`
        : `Ata ${a.code} vence em ${plural(days, 'dia', 'dias')} (${end})`,
    body: 'Avalie a prorrogação (até igual período, Lei 14.133/2021, art. 84) e as contratações que ainda dependem da ata.',
  };
}

/** Marco do uso do limite: o maior de `marks` já atingido, ou `null`. */
export function limitMark(usedPct: number, marks = ACCESSION_LIMIT_MARKS): number | null {
  const hit = [...marks].sort((a, b) => b - a).find((m) => usedPct >= m);
  return hit ?? null;
}

export async function runPriceRegistrationAlerts(
  client: PoolClient,
  tenantId: string,
  today: string,
  opts: { email: boolean; appUrl: string; contractMilestones: number[] },
): Promise<{ notifications: number; emails: number }> {
  const out = { notifications: 0, emails: 0 };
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
  const office = (
    permission: string,
    a: { organization_id: string; managing_unit_id: string | null },
  ) => inScope(client, permission, today, a.organization_id, a.managing_unit_id);

  // ------------------------------------------------------------ vigência da ata
  const max = Math.max(0, ...opts.contractMilestones);
  const atas = await client.query<{
    id: string;
    code: string;
    ends_on: string;
    days: number;
    organization_id: string;
    managing_unit_id: string | null;
  }>(
    `select pr.id, pr.number || '/' || pr.year as code, pr.ends_on::text as ends_on,
       (pr.ends_on - $1::date)::int as days, pr.organization_id, pr.managing_unit_id
     from contracts.price_registrations pr
     where pr.deleted_at is null and pr.status in ('vigente', 'suspensa')
       and pr.ends_on - $1::date <= $2
     order by pr.ends_on`,
    [today, max],
  );
  for (const a of atas.rows) {
    const milestone = milestoneFor(a.days, opts.contractMilestones);
    if (milestone === null) continue;
    await send(await office(PR_UPDATE, a), {
      kind: 'pr_expiry',
      entityId: a.id,
      milestone,
      type: a.days < 0 ? 'atas.vigencia_encerrada' : 'atas.vencimento',
      ...ataExpiryText({ code: a.code, endsOn: a.ends_on }, a.days),
      href: `/atas/${a.id}`,
    });
  }

  // ------------------------------------------------------------ prazo para contratar pela adesão
  const accessions = await client.query<{
    id: string;
    code: string;
    ata: string;
    expires_on: string;
    days: number;
    organization_id: string;
    managing_unit_id: string | null;
  }>(
    `select r.id, r.number || '/' || r.year as code, pr.number || '/' || pr.year as ata,
       r.expires_on::text as expires_on, (r.expires_on - $1::date)::int as days,
       pr.organization_id, pr.managing_unit_id
     from contracts.price_registration_requests r
     join contracts.price_registrations pr on pr.id = r.price_registration_id
     where pr.deleted_at is null and r.status = 'autorizada'
       and r.track in ('adesao_recebida', 'adesao_solicitada')
       and r.expires_on is not null and r.expires_on - $1::date between 0 and $2
       and exists (select 1 from contracts.pr_request_open_reserve(r.tenant_id, r.id) o
                   where o.open_quantity > 0)`,
    [today, Math.max(...ACCESSION_DEADLINE_MILESTONES)],
  );
  for (const r of accessions.rows) {
    const milestone = milestoneFor(r.days, ACCESSION_DEADLINE_MILESTONES);
    if (milestone === null) continue;
    await send(await office(PR_REQUEST_CREATE, r), {
      kind: 'pr_accession_deadline',
      entityId: r.id,
      milestone,
      type: 'atas.prazo_adesao',
      title:
        r.days === 0
          ? `Adesão ${r.code} (ata ${r.ata}): o prazo para contratar termina hoje`
          : `Adesão ${r.code} (ata ${r.ata}): ${plural(r.days, 'dia', 'dias')} para contratar (até ${formatDate(r.expires_on)})`,
      body: 'Sem contrato no prazo, a adesão expira e a reserva volta para a ata (Decreto 11.462/2023, art. 31, § 2º). Se for o caso, prorrogue o prazo dentro da vigência da ata.',
      href: `/atas/procedimentos/${r.id}`,
    });
  }

  // ------------------------------------------------------------ etapa além do prazo
  const overdue = await client.query<{
    id: string;
    code: string;
    track: string;
    ata: string;
    current_step: string;
    step_due_on: string;
    organization_id: string;
    managing_unit_id: string | null;
  }>(
    `select r.id, r.number || '/' || r.year as code, r.track, pr.number || '/' || pr.year as ata,
       r.current_step, r.step_due_on::text, pr.organization_id, pr.managing_unit_id
     from contracts.price_registration_requests r
     join contracts.price_registrations pr on pr.id = r.price_registration_id
     where pr.deleted_at is null and r.step_due_on < $1::date
       and r.status in ('em_instrucao', 'aguardando_gerenciador', 'aguardando_fornecedor', 'aguardando_decisao')`,
    [today],
  );
  for (const r of overdue.rows) {
    await send(
      await office(r.current_step === 'decisao' ? PR_REQUEST_DECIDE : PR_REQUEST_CREATE, r),
      {
        kind: 'pr_step_overdue',
        entityId: r.id,
        milestone: dateMark(r.step_due_on),
        type: 'atas.etapa_atrasada',
        title: `${TRACK_LABELS[r.track] ?? 'Procedimento'} ${r.code} (ata ${r.ata}) parado na ${STEP_LABELS[r.current_step] ?? r.current_step} desde ${formatDate(r.step_due_on)}`,
        body: 'O prazo da etapa terminou. Registre a manifestação, encaminhe ou decida o pedido.',
        href: `/atas/procedimentos/${r.id}`,
      },
    );
  }

  // ------------------------------------------------------------ limite total das adesões
  const limits = await client.query<{
    item_id: string;
    number: number;
    price_registration_id: string;
    ata: string;
    used_pct: string;
    organization_id: string;
    managing_unit_id: string | null;
  }>(
    `select l.item_id, l.number, l.price_registration_id, pr.number || '/' || pr.year as ata,
       (l.accession_used * 100 / l.total_limit)::text as used_pct,
       pr.organization_id, pr.managing_unit_id
     from contracts.price_registration_accession_limits l
     join contracts.price_registrations pr on pr.id = l.price_registration_id
     where pr.deleted_at is null and pr.status = 'vigente' and pr.role = 'gerenciador'
       and l.total_limit > 0 and l.accession_used * 100 >= l.total_limit * $1`,
    [Math.min(...ACCESSION_LIMIT_MARKS)],
  );
  for (const l of limits.rows) {
    const pct = Number(l.used_pct);
    const mark = limitMark(pct);
    if (mark === null) continue;
    await send(await office(PR_REQUEST_DECIDE, l), {
      kind: 'pr_accession_limit',
      entityId: l.item_id,
      milestone: mark,
      type: 'atas.limite_adesoes',
      title:
        mark >= 100
          ? `Item ${l.number} da ata ${l.ata}: limite total das adesões atingido`
          : `Item ${l.number} da ata ${l.ata}: adesões em ${Math.floor(pct)}% do limite total`,
      body: 'As adesões somadas não podem passar do dobro da quantidade registrada (Lei 14.133/2021, art. 86, § 5º). Novos pedidos dependerão de fundamentação.',
      href: `/atas/${l.price_registration_id}`,
    });
  }

  // ------------------------------------------------------------ certidão de fornecedor registrado
  const certificates = await client.query<{
    id: string;
    supplier: string;
    valid_until: string;
    days: number;
    price_registration_id: string;
    ata: string;
    organization_id: string;
    managing_unit_id: string | null;
  }>(
    `select distinct on (sd.id) sd.id, s.name as supplier, sd.valid_until::text as valid_until,
       (sd.valid_until - $1::date)::int as days, pr.id as price_registration_id,
       pr.number || '/' || pr.year as ata, pr.organization_id, pr.managing_unit_id
     from contracts.supplier_documents sd
     join contracts.suppliers s on s.id = sd.supplier_id
     join contracts.price_registration_suppliers rs on rs.supplier_id = sd.supplier_id and rs.status = 'ativo'
     join contracts.price_registrations pr on pr.id = rs.price_registration_id
     where sd.deleted_at is null and sd.status = 'current' and sd.kind = any($3::text[])
       and sd.valid_until is not null and sd.valid_until - $1::date <= $2
       and pr.deleted_at is null and pr.status = 'vigente'
     order by sd.id, pr.ends_on`,
    [today, CERTIFICATE_DAYS, CERTIFICATE_KINDS],
  );
  for (const c of certificates.rows) {
    const milestone = c.days < 0 ? EXPIRED : CERTIFICATE_DAYS;
    await send(await office(PR_UPDATE, c), {
      kind: 'pr_supplier_certificate',
      entityId: c.id,
      milestone,
      type: 'atas.certidao_fornecedor',
      title:
        c.days < 0
          ? `Certidão de ${c.supplier} (ata ${c.ata}) venceu em ${formatDate(c.valid_until)}`
          : `Certidão de ${c.supplier} (ata ${c.ata}) vence em ${formatDate(c.valid_until)}`,
      body: 'O fornecedor registrado precisa manter a regularidade para ser contratado. Peça a certidão atualizada antes da próxima contratação.',
      href: `/atas/${c.price_registration_id}`,
    });
  }

  // ------------------------------------------------------------ contrato decorrente fora da ata
  const mismatches = await client.query<{
    id: string;
    number: string;
    ata: string;
    after_end: boolean;
    over_price: number[] | null;
    organization_id: string;
    managing_unit_id: string | null;
  }>(
    `select c.id, c.number, pr.number || '/' || pr.year as ata,
       coalesce(c.signed_on, c.starts_on) > pr.ends_on as after_end,
       (select array_agg(i.number order by i.number)
        from contracts.contract_items ci
        join contracts.price_registration_items i on i.id = ci.price_registration_item_id
        where ci.contract_id = c.id
          and ci.unit_price > contracts.pr_item_price_on(i.tenant_id, i.id, coalesce(c.signed_on, c.starts_on))
       ) as over_price,
       c.organization_id, c.managing_unit_id
     from contracts.contracts c
     join contracts.price_registrations pr on pr.id = c.price_registration_id
     where c.deleted_at is null and c.status in ('active', 'suspended')`,
  );
  for (const c of mismatches.rows) {
    const problems: string[] = [];
    if (c.after_end) problems.push('assinado depois do fim da vigência da ata');
    if (c.over_price?.length) {
      problems.push(`preço acima do registrado no item ${c.over_price.join(', ')} da ata`);
    }
    if (problems.length === 0) continue;
    await send(await office(CONTRACT_UPDATE, c), {
      kind: 'pr_contract_mismatch',
      entityId: c.id,
      milestone: 0,
      type: 'atas.contrato_divergente',
      title: `Contrato ${c.number} (ata ${c.ata}): ${problems.join('; ')}`,
      body: 'Confira a validade da contratação decorrente e registre a justificativa ou a correção no processo.',
      href: `/contratos/${c.id}`,
    });
  }

  return out;
}
