import type { PoolClient } from 'pg';
import { EXPIRED, type Recipient, deliver, milestoneFor } from './alerts.js';
import { designated, inScope } from './finance-alerts.js';

/**
 * Alertas das alterações contratuais (módulo contracts.amendments), dentro da rotina diária. Os
 * prazos vêm da configuração do órgão (`contratos.alteracoes`):
 *
 * - etapa do procedimento além do prazo: quem instrui a trilha (ou decide, na etapa de decisão);
 * - pedido devolvido para complementação: quem registrou o pedido;
 * - instrumento em preparação sem assinatura além do prazo: quem formaliza;
 * - publicação no PNCP (art. 94): 20 dias úteis da assinatura na licitação, 10 na contratação
 *   direta; avisa 5 dias antes, no dia e depois;
 * - anualidade do reajuste completa sem pedido (arts. 25, § 7º, e 92, § 3º);
 * - anualidade da convenção coletiva completa sem repactuação (art. 135);
 * - limite de vigência dos contínuos (art. 107: 10 anos; Lei 8.666, art. 57, II: 60 meses);
 * - reequilíbrio ou repactuação em aberto perto do fim da vigência ou com prorrogação em curso
 *   (arts. 131, parágrafo único, e 135);
 * - aditivo deferido com efeitos iniciados e sem termo formalizado (art. 132: no máximo 1 mês).
 *
 * Cada aviso sai uma vez por marco e pessoa (`contracts.alert_deliveries`). Dias úteis seguem o
 * calendário do órgão (fase 10): sem sábados, domingos, feriados nacionais e os feriados, pontos
 * facultativos e dias sem expediente cadastrados (`core.deadline_on`, art. 183 da Lei 14.133).
 */

export interface ChangeAlertSettings {
  signatureDays: number;
  publicationWarningDays: number;
  rebalancingEndDays: number;
}

export const CHANGE_ALERT_DEFAULTS: ChangeAlertSettings = {
  signatureDays: 7,
  publicationWarningDays: 5,
  rebalancingEndDays: 30,
};

const int = (v: unknown, min: number, max: number, fallback: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : fallback;

export async function readChangeAlertSettings(client: PoolClient): Promise<ChangeAlertSettings> {
  const { rows } = await client.query<{ value: Record<string, unknown> | null }>(
    `select value from core.tenant_settings where key = 'contratos.alteracoes'`,
  );
  const v = rows[0]?.value ?? {};
  const d = CHANGE_ALERT_DEFAULTS;
  return {
    signatureDays: int(v.signatureDays, 1, 90, d.signatureDays),
    publicationWarningDays: int(v.publicationWarningDays, 1, 15, d.publicationWarningDays),
    rebalancingEndDays: int(v.rebalancingEndDays, 1, 180, d.rebalancingEndDays),
  };
}

const TRACK_PERMISSION: Record<string, string> = {
  aditivo: 'contracts:amendment:manage',
  registro: 'contracts:amendment:manage',
  apostilamento: 'contracts:apostille:manage',
  reajuste: 'contracts:price_adjustment:manage',
  repactuacao: 'contracts:price_adjustment:manage',
  reequilibrio: 'contracts:rebalancing:manage',
};
const DECIDE = 'contracts:change:decide';
const FORMALIZE = 'contracts:change:formalize';

const STEP_LABELS: Record<string, string> = {
  registro: 'registro',
  analise_documental: 'análise documental',
  analise_gestor: 'análise do gestor',
  manifestacao_tecnica: 'manifestação técnica',
  analise_financeira: 'análise financeira',
  analise_juridica: 'análise jurídica',
  decisao: 'decisão',
  formalizacao: 'formalização',
  assinatura: 'assinatura',
  publicacao: 'publicação',
  atualizacao_contrato: 'atualização do contrato',
  encerramento: 'encerramento',
};

const formatDate = (iso: string) => iso.split('-').reverse().join('/');
/** Data como inteiro AAAAMMDD: marco que muda quando o prazo muda. */
const dateMark = (iso: string) => Number(iso.replace(/-/g, ''));

export function publicationText(
  i: { label: string; contract: string; deadline: string; direct: boolean },
  days: number,
) {
  const prazo = i.direct ? '10 dias úteis (contratação direta)' : '20 dias úteis (licitação)';
  const title =
    days < 0
      ? `Publicação vencida desde ${formatDate(i.deadline)}: ${i.label} do contrato ${i.contract}`
      : days === 0
        ? `Publicação vence hoje: ${i.label} do contrato ${i.contract}`
        : `Publicação vence em ${days} dias (${formatDate(i.deadline)}): ${i.label} do contrato ${i.contract}`;
  return {
    title,
    body: `A divulgação no PNCP é condição de eficácia do instrumento e deve ocorrer em até ${prazo} da assinatura (Lei 14.133/2021, art. 94). Registre a publicação com data e referência.`,
  };
}

const OPEN = `('solicitada', 'em_instrucao', 'aguardando_documentos', 'aguardando_decisao')`;
const PENDING = `('solicitada', 'em_instrucao', 'aguardando_documentos', 'aguardando_decisao',
  'deferida', 'deferida_parcialmente', 'em_formalizacao')`;

export async function runChangeAlerts(
  client: PoolClient,
  tenantId: string,
  today: string,
  opts: { email: boolean; appUrl: string },
): Promise<{ notifications: number; emails: number }> {
  const out = { notifications: 0, emails: 0 };
  const s = await readChangeAlertSettings(client);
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
    c: { organization_id: string; managing_unit_id: string | null },
  ) => inScope(client, permission, today, c.organization_id, c.managing_unit_id);

  // ------------------------------------------------------------ etapa além do prazo
  const overdue = await client.query<{
    id: string;
    code: string;
    track: string;
    current_step: string;
    step_due_on: string;
    contract_id: string;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
  }>(
    `select ch.id, ch.number || '/' || ch.year as code, ch.track, ch.current_step,
       ch.step_due_on::text, c.id as contract_id, c.number as contract, c.organization_id,
       c.managing_unit_id
     from contracts.contract_changes ch
     join contracts.contracts c on c.id = ch.contract_id
     where c.deleted_at is null and ch.status in ${OPEN} and ch.status <> 'aguardando_documentos'
       and ch.step_due_on < $1::date`,
    [today],
  );
  for (const ch of overdue.rows) {
    const recipients =
      ch.current_step === 'decisao'
        ? await office(DECIDE, ch)
        : [
            ...(await office(TRACK_PERMISSION[ch.track]!, ch)),
            ...(ch.current_step === 'analise_gestor'
              ? await designated(client, ch.contract_id, today, ['manager'])
              : []),
          ];
    await send(recipients, {
      kind: 'change_step_overdue',
      entityId: ch.id,
      milestone: dateMark(ch.step_due_on),
      type: 'alteracoes.etapa_atrasada',
      title: `Pedido ${ch.code} (contrato ${ch.contract}) parado na ${STEP_LABELS[ch.current_step] ?? ch.current_step} desde ${formatDate(ch.step_due_on)}`,
      body: 'O prazo da etapa terminou. Registre a manifestação, encaminhe ou devolva o pedido com despacho.',
      href: `/contratos/alteracoes/${ch.id}`,
    });
  }

  // ------------------------------------------------------------ pedido devolvido
  const returned = await client.query<{
    id: string;
    code: string;
    contract: string;
    since: string;
    user_id: string;
    email: string;
  }>(
    `select ch.id, ch.number || '/' || ch.year as code, c.number as contract,
       ch.updated_at::date::text as since, u.id as user_id, u.email
     from contracts.contract_changes ch
     join contracts.contracts c on c.id = ch.contract_id
     join core.users u on u.id = ch.created_by
     join core.memberships m on m.user_id = u.id and m.tenant_id = ch.tenant_id and m.status = 'active'
     where c.deleted_at is null and ch.status = 'aguardando_documentos'`,
  );
  for (const ch of returned.rows) {
    await send([{ user_id: ch.user_id, email: ch.email }], {
      kind: 'change_returned',
      entityId: ch.id,
      milestone: dateMark(ch.since),
      type: 'alteracoes.pedido_devolvido',
      title: `Pedido ${ch.code} (contrato ${ch.contract}) devolvido para complementação`,
      body: 'Junte os documentos ou as informações pedidas no despacho e devolva o pedido para análise.',
      href: `/contratos/alteracoes/${ch.id}`,
    });
  }

  // ------------------------------------------------------------ instrumento sem assinatura
  const unsigned = await client.query<{
    id: string;
    kind: string;
    number: number;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
    since: string;
  }>(
    `select i.id, i.kind, i.number, c.number as contract, c.organization_id, c.managing_unit_id,
       i.created_at::date::text as since
     from contracts.contract_instruments i
     join contracts.contracts c on c.id = i.contract_id
     where c.deleted_at is null and i.status = 'rascunho' and i.signed_on is null
       and i.created_at::date + $2::int < $1::date`,
    [today, s.signatureDays],
  );
  for (const i of unsigned.rows) {
    await send(await office(FORMALIZE, i), {
      kind: 'instrument_unsigned',
      entityId: i.id,
      milestone: 1,
      type: 'alteracoes.instrumento_sem_assinatura',
      title: `${instrumentLabel(i.kind, i.number)} do contrato ${i.contract} aguarda assinatura desde ${formatDate(i.since)}`,
      body: 'Colha as assinaturas, anexe o arquivo assinado e formalize. Sem formalização, a alteração não produz efeitos.',
      href: `/contratos/instrumentos/${i.id}`,
    });
  }

  // ------------------------------------------------------------ publicação (art. 94)
  const publication = await client.query<{
    id: string;
    kind: string;
    number: number;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
    direct: boolean;
    deadline: string;
    days: number;
  }>(
    `select i.id, i.kind, i.number, c.number as contract, c.organization_id, c.managing_unit_id,
       d.direct, d.deadline::text, (d.deadline - $1::date)::int as days
     from contracts.contract_instruments i
     join contracts.contracts c on c.id = i.contract_id
     cross join lateral (
       select coalesce(c.procurement_origin, 'licitacao') <> 'licitacao' as direct
     ) o
     cross join lateral (
       select o.direct,
         core.deadline_on(i.signed_on, case when o.direct then 10 else 20 end, true,
           c.organization_id) as deadline
     ) d
     where c.deleted_at is null and i.status = 'formalizado' and i.published_on is null
       and i.publication_required and i.kind <> 'registro'
       and d.deadline - $1::date <= $2`,
    [today, s.publicationWarningDays],
  );
  for (const i of publication.rows) {
    const milestone = milestoneFor(i.days, [s.publicationWarningDays]);
    if (milestone === null) continue;
    await send(await office(FORMALIZE, i), {
      kind: 'instrument_publication',
      entityId: i.id,
      milestone,
      type:
        milestone === EXPIRED ? 'alteracoes.publicacao_vencida' : 'alteracoes.publicacao_a_vencer',
      ...publicationText(
        {
          label: instrumentLabel(i.kind, i.number),
          contract: i.contract,
          deadline: i.deadline,
          direct: i.direct,
        },
        i.days,
      ),
      href: `/contratos/instrumentos/${i.id}`,
    });
  }

  // ------------------------------------------------------------ anualidade do reajuste
  const readjust = await client.query<{
    id: string;
    number: string;
    organization_id: string;
    managing_unit_id: string | null;
    anchor: string;
    anniversary: string;
  }>(
    `select c.id, c.number, c.organization_id, c.managing_unit_id, a.anchor::text,
       (a.anchor + interval '1 year')::date::text as anniversary
     from contracts.contracts c
     cross join lateral (
       select coalesce(
         (select max(pa.effects_on) from contracts.price_adjustments pa
          join contracts.contract_changes ch on ch.id = pa.change_id
          where pa.contract_id = c.id and ch.status in ('formalizada', 'encerrada')),
         c.base_date, c.starts_on) as anchor
     ) a
     where c.deleted_at is null and c.status in ('active', 'suspended')
       and a.anchor + interval '1 year' <= $1::date
       and c.ends_on >= $1::date
       and not exists (select 1 from contracts.cost_sheets s where s.contract_id = c.id and s.active)
       and not exists (
         select 1 from contracts.contract_changes ch
         where ch.contract_id = c.id and ch.track = 'reajuste'
           and ch.status not in ('cancelada', 'indeferida')
           and coalesce(ch.effects_start_on, ch.requested_on) > a.anchor)`,
    [today],
  );
  for (const c of readjust.rows) {
    await send(await office(TRACK_PERMISSION.reajuste!, c), {
      kind: 'readjustment_due',
      entityId: c.id,
      milestone: Number(c.anniversary.slice(0, 4)),
      type: 'alteracoes.reajuste_anualidade',
      title: `Contrato ${c.number}: anualidade do reajuste completa em ${formatDate(c.anniversary)}`,
      body: `A data-base é ${formatDate(c.anchor)}. Verifique a cláusula de reajuste e registre o pedido, ou anote a renúncia ou a falta de previsão (Lei 14.133/2021, arts. 25, § 7º, e 92, § 3º).`,
      href: `/contratos/${c.id}/alteracoes`,
    });
  }

  // ------------------------------------------------------------ anualidade da convenção (art. 135)
  const repact = await client.query<{
    id: string;
    category: string;
    contract_id: string;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
    anchor: string;
    anniversary: string;
  }>(
    `select s.id, s.category, c.id as contract_id, c.number as contract, c.organization_id,
       c.managing_unit_id, b.anchor::text, (b.anchor + interval '1 year')::date::text as anniversary
     from contracts.cost_sheets s
     join contracts.contracts c on c.id = s.contract_id
     cross join lateral (
       select coalesce(sv.agreement_valid_from, sv.reference_date) as anchor
       from contracts.cost_sheet_versions sv
       left join contracts.contract_changes ch on ch.id = sv.change_id
       where sv.sheet_id = s.id and sv.status = 'fechada'
         and (sv.kind = 'original' or (sv.kind = 'aprovada' and ch.status in ('formalizada', 'encerrada')))
       order by sv.version desc limit 1
     ) b
     where c.deleted_at is null and c.status in ('active', 'suspended') and s.active
       and c.ends_on >= $1::date and b.anchor + interval '1 year' <= $1::date
       and not exists (
         select 1 from contracts.cost_sheet_versions v2
         join contracts.contract_changes ch on ch.id = v2.change_id
         where v2.sheet_id = s.id and ch.status not in ('cancelada', 'indeferida')
           and ch.requested_on > b.anchor)`,
    [today],
  );
  for (const r of repact.rows) {
    await send(await office(TRACK_PERMISSION.repactuacao!, r), {
      kind: 'repactuation_due',
      entityId: r.id,
      milestone: Number(r.anniversary.slice(0, 4)),
      type: 'alteracoes.repactuacao_anualidade',
      title: `Contrato ${r.contract}: anualidade da convenção de ${r.category} completa em ${formatDate(r.anniversary)}`,
      body: `A data-base da planilha vigente é ${formatDate(r.anchor)}. A repactuação deve ser pedida antes da prorrogação ou do fim do contrato, sob pena de preclusão (art. 135).`,
      href: `/contratos/${r.contract_id}/alteracoes`,
    });
  }

  // ------------------------------------------------------------ limite de vigência (art. 107)
  const limit = await client.query<{
    id: string;
    number: string;
    organization_id: string;
    managing_unit_id: string | null;
    starts_on: string;
    ends_on: string;
    limit_on: string;
    months: number;
  }>(
    `select c.id, c.number, c.organization_id, c.managing_unit_id, c.starts_on::text,
       c.ends_on::text, l.limit_on::text, l.months
     from contracts.contracts c
     cross join lateral (
       select case when c.legal_regime = 'lei_8666' then 60 else 120 end as months
     ) m
     cross join lateral (
       select m.months, (c.starts_on + make_interval(months => m.months) - interval '1 day')::date as limit_on
     ) l
     where c.deleted_at is null and c.status in ('active', 'suspended')
       and c.validity_regime = 'servico_continuo' and c.starts_on is not null
       and c.ends_on + interval '1 year' > l.limit_on`,
  );
  for (const c of limit.rows) {
    const exceeded = c.ends_on > c.limit_on;
    const basis =
      c.months === 60
        ? 'Lei 8.666/1993, art. 57, II (60 meses, prorrogáveis por mais 12 em caráter excepcional)'
        : 'Lei 14.133/2021, art. 107 (até 10 anos)';
    await send(await office(TRACK_PERMISSION.aditivo!, c), {
      kind: 'term_limit',
      entityId: c.id,
      milestone: exceeded ? EXPIRED : 1,
      type: 'alteracoes.limite_vigencia',
      title: exceeded
        ? `Contrato ${c.number}: a vigência passa do limite legal (${formatDate(c.limit_on)})`
        : `Contrato ${c.number}: nova prorrogação de 12 meses passaria do limite legal (${formatDate(c.limit_on)})`,
      body: `Início em ${formatDate(c.starts_on)}, fim vigente em ${formatDate(c.ends_on)}. Limite: ${basis}. Planeje a nova contratação.`,
      href: `/contratos/${c.id}/alteracoes`,
    });
  }

  // ------------------------------------------------------------ reequilíbrio e repactuação em aberto
  const pending = await client.query<{
    id: string;
    code: string;
    track: string;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
    ends_on: string;
    days: number;
    extension: string | null;
  }>(
    `select ch.id, ch.number || '/' || ch.year as code, ch.track, c.number as contract,
       c.organization_id, c.managing_unit_id, c.ends_on::text, (c.ends_on - $1::date)::int as days,
       (select p.number || '/' || p.year from contracts.contract_changes p
        where p.contract_id = c.id and p.id <> ch.id and p.status in ${PENDING}
          and exists (select 1 from contracts.contract_change_lines l
                      where l.change_id = p.id and l.nature = 'prazo')
        order by p.created_at limit 1) as extension
     from contracts.contract_changes ch
     join contracts.contracts c on c.id = ch.contract_id
     where c.deleted_at is null and c.status in ('active', 'suspended')
       and ch.track in ('reequilibrio', 'repactuacao') and ch.status in ${OPEN}`,
    [today],
  );
  for (const ch of pending.rows) {
    const what = ch.track === 'reequilibrio' ? 'reequilíbrio' : 'repactuação';
    const basis = ch.track === 'reequilibrio' ? 'art. 131, parágrafo único' : 'art. 135';
    const recipients = [
      ...(await office(TRACK_PERMISSION[ch.track]!, ch)),
      ...(await office(DECIDE, ch)),
    ];
    if (ch.extension) {
      await send(recipients, {
        kind: 'rebalancing_before_end',
        entityId: ch.id,
        milestone: 1000,
        type: 'alteracoes.pendente_com_prorrogacao',
        title: `Contrato ${ch.contract}: prorrogação ${ch.extension} em curso com ${what} ${ch.code} em aberto`,
        body: `Decida o pedido de ${what} antes de formalizar a prorrogação, ou registre a ressalva no termo (${basis}).`,
        href: `/contratos/alteracoes/${ch.id}`,
      });
    }
    const milestone = milestoneFor(ch.days, [s.rebalancingEndDays, 7]);
    if (milestone === null || milestone === EXPIRED) continue;
    await send(recipients, {
      kind: 'rebalancing_before_end',
      entityId: ch.id,
      milestone,
      type: 'alteracoes.pendente_fim_vigencia',
      title: `Pedido de ${what} ${ch.code} em aberto: o contrato ${ch.contract} vence em ${formatDate(ch.ends_on)}`,
      body: `Conclua a análise e a decisão durante a vigência (${basis}).`,
      href: `/contratos/alteracoes/${ch.id}`,
    });
  }

  // ------------------------------------------------------------ aditivo sem termo (art. 132)
  const unformalized = await client.query<{
    id: string;
    code: string;
    contract: string;
    organization_id: string;
    managing_unit_id: string | null;
    effects_on: string;
    deadline: string;
  }>(
    `select ch.id, ch.number || '/' || ch.year as code, c.number as contract, c.organization_id,
       c.managing_unit_id, e.effects_on::text, (e.effects_on + interval '1 month')::date::text as deadline
     from contracts.contract_changes ch
     join contracts.contracts c on c.id = ch.contract_id
     cross join lateral (select coalesce(ch.effects_start_on, ch.authorized_on) as effects_on) e
     where c.deleted_at is null and ch.track = 'aditivo'
       and ch.status in ('deferida', 'deferida_parcialmente', 'em_formalizacao')
       and e.effects_on <= $1::date`,
    [today],
  );
  for (const ch of unformalized.rows) {
    const late = ch.deadline < today;
    await send(
      [...(await office(TRACK_PERMISSION.aditivo!, ch)), ...(await office(FORMALIZE, ch))],
      {
        kind: 'unformalized_change',
        entityId: ch.id,
        milestone: late ? EXPIRED : 1,
        type: late ? 'alteracoes.aditivo_sem_termo_vencido' : 'alteracoes.aditivo_sem_termo',
        title: late
          ? `Pedido ${ch.code} (contrato ${ch.contract}): termo aditivo não formalizado um mês depois dos efeitos`
          : `Pedido ${ch.code} (contrato ${ch.contract}): efeitos desde ${formatDate(ch.effects_on)} sem termo aditivo`,
        body: `A formalização do termo é condição para a execução; com antecipação justificada, deve ocorrer em até um mês, até ${formatDate(ch.deadline)} (Lei 14.133/2021, art. 132).`,
        href: `/contratos/alteracoes/${ch.id}`,
      },
    );
  }

  return out;
}

function instrumentLabel(kind: string, number: number): string {
  if (kind === 'termo_aditivo') return `${number}º termo aditivo`;
  if (kind === 'apostila') return `${number}ª apostila`;
  return `Registro ${number}`;
}
