import type { PoolClient } from 'pg';
import { readFinanceAlertSettings } from './finance-alerts.js';

/**
 * Pontos de atenção (fase 12, entrega 5, módulo `contracts.risks`). Roda na rotina diária de
 * alertas, depois dos avisos: cada regra devolve as condições que existem hoje; a sincronização
 * abre o ponto que falta (um aberto por regra e assunto), atualiza nível e evidências do que já
 * existe e encerra automaticamente, com registro, o que deixou de existir. Ponto descartado com
 * justificativa não volta enquanto a mesma condição persistir. Nada aqui usa IA: as projeções são
 * contas, com período, fórmula e limitação nas evidências.
 */

export type AttentionLevel = 'informativo' | 'baixo' | 'moderado' | 'alto' | 'critico';
export type AttentionCategory = 'prazo' | 'financeiro' | 'execucao' | 'documental' | 'governanca';

export interface AttentionCandidate {
  subjectKey: string;
  entityType: string;
  entityId: string | null;
  contractId: string | null;
  supplierId: string | null;
  level: AttentionLevel;
  title: string;
  evidence: Record<string, unknown>;
  suggestion: string;
}

export interface AttentionModules {
  inspection: boolean;
  finance: boolean;
  amendments: boolean;
}

interface Rule {
  code: string;
  origin: 'regra' | 'projecao';
  category: AttentionCategory;
  criterion: string;
  /** Módulo de que a regra depende (sem ele a regra não roda e seus pontos ficam como estão). */
  needs?: keyof AttentionModules;
  collect(client: PoolClient, today: string): Promise<AttentionCandidate[]>;
}

/** Meses de histórico olhados pela projeção de saldo e mínimo de meses com consumo. */
export const PROJECTION_WINDOW_MONTHS = 6;
export const PROJECTION_MIN_MONTHS = 3;
/** Concentração: vencimentos no mesmo mês, nos próximos meses, a partir deste mínimo. */
export const CONCENTRATION_MONTHS_AHEAD = 6;
export const CONCENTRATION_MIN_CONTRACTS = 3;

const formatDate = (iso: string) => iso.split('-').reverse().join('/');
const brl = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 });
const days = (n: number) => `${n} ${Math.abs(n) === 1 ? 'dia' : 'dias'}`;

const contractExpiry: Rule = {
  code: 'contrato_vencimento',
  origin: 'regra',
  category: 'prazo',
  criterion: 'Contrato vigente ou suspenso que termina nos próximos 90 dias.',
  async collect(client, today) {
    const { rows } = await client.query<{
      id: string;
      number: string;
      ends_on: string;
      days: number;
    }>(
      `select c.id, c.number, c.ends_on::text as ends_on, (c.ends_on - $1::date)::int as days
       from contracts.contracts c
       where c.deleted_at is null and c.status in ('active', 'suspended')
         and c.ends_on is not null and c.ends_on - $1::date between 0 and 90`,
      [today],
    );
    return rows.map((c) => ({
      subjectKey: `contrato:${c.id}`,
      entityType: 'contrato',
      entityId: c.id,
      contractId: c.id,
      supplierId: null,
      level:
        c.days <= 15 ? 'alto' : c.days <= 30 ? 'moderado' : c.days <= 60 ? 'baixo' : 'informativo',
      title: `Contrato ${c.number} termina em ${formatDate(c.ends_on)} (${c.days === 0 ? 'hoje' : `em ${days(c.days)}`})`,
      evidence: { contrato: c.number, fim_vigencia: c.ends_on, dias_restantes: c.days },
      suggestion:
        'Avalie a prorrogação ou uma nova contratação a tempo. O sistema não presume prorrogação: registre o termo aditivo, se houver.',
    }));
  },
};

const contractExpired: Rule = {
  code: 'contrato_vigencia_encerrada',
  origin: 'regra',
  category: 'prazo',
  criterion: 'Contrato ainda vigente ou suspenso no sistema com o fim da vigência já passado.',
  async collect(client, today) {
    const { rows } = await client.query<{
      id: string;
      number: string;
      ends_on: string;
      days: number;
    }>(
      `select c.id, c.number, c.ends_on::text as ends_on, ($1::date - c.ends_on)::int as days
       from contracts.contracts c
       where c.deleted_at is null and c.status in ('active', 'suspended')
         and c.ends_on is not null and c.ends_on < $1::date`,
      [today],
    );
    return rows.map((c) => ({
      subjectKey: `contrato:${c.id}`,
      entityType: 'contrato',
      entityId: c.id,
      contractId: c.id,
      supplierId: null,
      level: 'critico',
      title: `Contrato ${c.number} com vigência encerrada em ${formatDate(c.ends_on)} sem registro de prorrogação`,
      evidence: { contrato: c.number, fim_vigencia: c.ends_on, dias_desde_o_fim: c.days },
      suggestion: 'Registre o termo aditivo de prorrogação, se houver, ou encerre o contrato.',
    }));
  },
};

const CERTIFICATE_LABELS: Record<string, string> = {
  cnd_federal: 'CND federal',
  cnd_estadual: 'CND estadual',
  cnd_municipal: 'CND municipal',
  cndt: 'CNDT',
  crf_fgts: 'CRF do FGTS',
};

const supplierCertificate: Rule = {
  code: 'certidao_fornecedor',
  origin: 'regra',
  category: 'documental',
  criterion:
    'Certidão de regularidade vigente de fornecedor com contrato em execução vencida ou vencendo em até 15 dias.',
  async collect(client, today) {
    const { rows } = await client.query<{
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
       where sd.deleted_at is null and sd.status = 'current' and sd.kind = any($2::text[])
         and sd.valid_until is not null and sd.valid_until - $1::date <= 15
         and exists (select 1 from contracts.contracts c
                     where c.supplier_id = sd.supplier_id and c.deleted_at is null
                       and c.status in ('active', 'suspended'))`,
      [today, Object.keys(CERTIFICATE_LABELS)],
    );
    return rows.map((d) => {
      const label = CERTIFICATE_LABELS[d.kind] ?? 'Certidão';
      return {
        subjectKey: `certidao:${d.id}`,
        entityType: 'certidao',
        entityId: d.id,
        contractId: null,
        supplierId: d.supplier_id,
        level: d.days < 0 ? 'alto' : 'moderado',
        title:
          d.days < 0
            ? `${label} de ${d.supplier} venceu em ${formatDate(d.valid_until)}`
            : `${label} de ${d.supplier} vence em ${formatDate(d.valid_until)}`,
        evidence: {
          fornecedor: d.supplier,
          certidao: label,
          validade: d.valid_until,
          dias: d.days,
        },
        suggestion:
          'Peça a certidão atualizada ao fornecedor e registre no cadastro. Se não houver regularização, avalie as providências previstas no contrato.',
      };
    });
  },
};

const correctiveActionOverdue: Rule = {
  code: 'providencia_vencida',
  origin: 'regra',
  category: 'execucao',
  criterion: 'Providência da fiscalização pendente ou em andamento com prazo vencido.',
  needs: 'inspection',
  async collect(client, today) {
    const { rows } = await client.query<{
      id: string;
      contract_id: string;
      contract: string;
      required_action: string;
      due_on: string;
      days: number;
    }>(
      `select a.id, a.contract_id, c.number as contract, a.required_action,
         a.due_on::text as due_on, ($1::date - a.due_on)::int as days
       from contracts.corrective_actions a
       join contracts.contracts c on c.id = a.contract_id
       where a.status in ('pendente', 'em_andamento') and c.deleted_at is null
         and a.due_on < $1::date`,
      [today],
    );
    return rows.map((a) => ({
      subjectKey: `providencia:${a.id}`,
      entityType: 'providencia',
      entityId: a.id,
      contractId: a.contract_id,
      supplierId: null,
      level: a.days > 30 ? 'alto' : 'moderado',
      title: `Providência vencida há ${days(a.days)} no contrato ${a.contract}`,
      evidence: {
        contrato: a.contract,
        providencia: a.required_action.slice(0, 300),
        prazo: a.due_on,
        dias_de_atraso: a.days,
      },
      suggestion:
        'Cobre a providência da contratada ou registre a conclusão na fiscalização. Persistindo, avalie notificar a contratada.',
    }));
  },
};

const invoiceStalled: Rule = {
  code: 'nota_parada',
  origin: 'regra',
  category: 'financeiro',
  criterion:
    'Nota fiscal parada na conferência ou aguardando atesto além do prazo configurado no financeiro.',
  needs: 'finance',
  async collect(client, today) {
    const s = await readFinanceAlertSettings(client);
    const { rows } = await client.query<{
      id: string;
      number: string;
      status: string;
      contract_id: string;
      contract: string;
      since: string;
      days: number;
    }>(
      `select i.id, i.number, i.status, i.contract_id, c.number as contract, x.since::text,
         ($1::date - x.since)::int as days
       from contracts.invoices i
       join contracts.contracts c on c.id = i.contract_id
       cross join lateral (
         select case when i.status = 'aguardando_atesto' then i.updated_at::date
                     else i.received_on end as since
       ) x
       where c.deleted_at is null and (
         (i.status in ('recebida', 'em_conferencia') and i.received_on + $2::int < $1::date)
         or (i.status = 'aguardando_atesto' and i.updated_at::date + $3::int < $1::date))`,
      [today, s.invoiceReviewDays, s.invoiceAttestDays],
    );
    return rows.map((i) => ({
      subjectKey: `nota:${i.id}`,
      entityType: 'nota_fiscal',
      entityId: i.id,
      contractId: i.contract_id,
      supplierId: null,
      level: i.days > 30 ? 'alto' : 'moderado',
      title: `Nota fiscal ${i.number} do contrato ${i.contract} ${i.status === 'aguardando_atesto' ? 'aguardando atesto' : 'em conferência'} há ${days(i.days)}`,
      evidence: {
        contrato: i.contract,
        nota: i.number,
        situacao: i.status,
        desde: i.since,
        prazo_configurado_dias:
          i.status === 'aguardando_atesto' ? s.invoiceAttestDays : s.invoiceReviewDays,
      },
      suggestion:
        'Conclua a conferência ou o atesto, ou registre a pendência que impede o andamento.',
    }));
  },
};

const commitmentLow: Rule = {
  code: 'empenho_saldo_baixo',
  origin: 'regra',
  category: 'financeiro',
  criterion: 'Empenho ativo com saldo disponível abaixo do percentual configurado no financeiro.',
  needs: 'finance',
  async collect(client) {
    const s = await readFinanceAlertSettings(client);
    const { rows } = await client.query<{
      id: string;
      number: string;
      year: number;
      contract_id: string;
      contract: string;
      available: string;
      committed: string;
    }>(
      `select e.id, e.number, e.year, e.contract_id, c.number as contract,
         b.available_amount::text as available, b.committed_amount::text as committed
       from contracts.commitments e
       join contracts.commitment_balances b on b.commitment_id = e.id
       join contracts.contracts c on c.id = e.contract_id
       where c.deleted_at is null and c.status in ('active', 'suspended')
         and b.balance_status = 'ativo' and b.committed_amount > 0
         and b.available_amount * 100 < b.committed_amount * $1::int`,
      [s.commitmentLowBalancePct],
    );
    return rows.map((e) => ({
      subjectKey: `empenho:${e.id}`,
      entityType: 'empenho',
      entityId: e.id,
      contractId: e.contract_id,
      supplierId: null,
      level: Number(e.available) <= 0 ? 'alto' : 'moderado',
      title: `Empenho ${e.number}/${e.year} do contrato ${e.contract} com saldo de ${brl(Number(e.available))}`,
      evidence: {
        contrato: e.contract,
        empenho: `${e.number}/${e.year}`,
        saldo_disponivel: Number(e.available),
        valor_empenhado: Number(e.committed),
        percentual_configurado: s.commitmentLowBalancePct,
      },
      suggestion: 'Avalie o reforço do empenho antes das próximas notas.',
    }));
  },
};

const paymentOverdue: Rule = {
  code: 'pagamento_vencido',
  origin: 'regra',
  category: 'financeiro',
  criterion:
    'Liquidação com valor a pagar além do prazo de pagamento configurado no financeiro (ordem cronológica).',
  needs: 'finance',
  async collect(client, today) {
    const s = await readFinanceAlertSettings(client);
    const { rows } = await client.query<{
      id: string;
      document: string;
      contract_id: string;
      contract: string;
      due_on: string;
      days: number;
      to_pay: string;
    }>(
      `select l.id, l.document_number as document, l.contract_id, c.number as contract,
         d.due_on::text as due_on, ($1::date - d.due_on)::int as days,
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
         and d.due_on < $1::date`,
      [today, s.paymentDays, s.queueBasis],
    );
    return rows.map((l) => ({
      subjectKey: `liquidacao:${l.id}`,
      entityType: 'liquidacao',
      entityId: l.id,
      contractId: l.contract_id,
      supplierId: null,
      level: 'alto',
      title: `Pagamento da liquidação ${l.document} (contrato ${l.contract}) vencido há ${days(l.days)}`,
      evidence: {
        contrato: l.contract,
        liquidacao: l.document,
        vencimento: l.due_on,
        a_pagar: Number(l.to_pay),
      },
      suggestion:
        'Programe o pagamento respeitando a ordem cronológica, ou registre a justificativa.',
    }));
  },
};

const termLimit: Rule = {
  code: 'limite_vigencia',
  origin: 'regra',
  category: 'governanca',
  criterion:
    'Serviço contínuo cujo fim da vigência passa do limite legal (60 meses na Lei 8.666/1993; 10 anos na Lei 14.133/2021) ou fica a menos de um ano dele.',
  needs: 'amendments',
  async collect(client) {
    const { rows } = await client.query<{
      id: string;
      number: string;
      ends_on: string;
      limit_on: string;
      months: number;
    }>(
      `select c.id, c.number, c.ends_on::text, l.limit_on::text, l.months
       from contracts.contracts c
       cross join lateral (
         select case when c.legal_regime = 'lei_8666' then 60 else 120 end as months
       ) m
       cross join lateral (
         select m.months,
           (c.starts_on + make_interval(months => m.months) - interval '1 day')::date as limit_on
       ) l
       where c.deleted_at is null and c.status in ('active', 'suspended')
         and c.validity_regime = 'servico_continuo' and c.starts_on is not null
         and c.ends_on + interval '1 year' > l.limit_on`,
    );
    return rows.map((c) => {
      const exceeded = c.ends_on > c.limit_on;
      return {
        subjectKey: `contrato:${c.id}`,
        entityType: 'contrato',
        entityId: c.id,
        contractId: c.id,
        supplierId: null,
        level: exceeded ? 'critico' : 'moderado',
        title: exceeded
          ? `Contrato ${c.number} com vigência além do limite legal (${formatDate(c.limit_on)})`
          : `Contrato ${c.number} a menos de um ano do limite legal de vigência (${formatDate(c.limit_on)})`,
        evidence: {
          contrato: c.number,
          fim_vigencia: c.ends_on,
          limite: c.limit_on,
          limite_meses: c.months,
        },
        suggestion: exceeded
          ? 'Confira a base legal das prorrogações registradas.'
          : 'Planeje a nova contratação: não há prorrogação possível depois do limite.',
      };
    });
  },
};

/**
 * Conta da projeção de saldo: média mensal do período, saldo a executar e data estimada de
 * esgotamento. Nulo quando não há consumo ou o saldo dura até o fim da vigência.
 */
export function projectBalance(i: {
  windowTotal: number;
  currentValue: number;
  liquidated: number;
  endsOn: string;
  today: string;
}): { monthly: number; remaining: number; exhaustion: string; gapDays: number } | null {
  const monthly = i.windowTotal / PROJECTION_WINDOW_MONTHS;
  if (monthly <= 0) return null;
  const remaining = i.currentValue - i.liquidated;
  const monthsLeft = Math.max(0, remaining) / monthly;
  const d = new Date(`${i.today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.floor(monthsLeft * 30.44));
  const exhaustion = d.toISOString().slice(0, 10);
  if (exhaustion >= i.endsOn) return null;
  const gapDays = Math.round((Date.parse(`${i.endsOn}T00:00:00Z`) - d.getTime()) / 86_400_000);
  return { monthly, remaining, exhaustion, gapDays };
}

/**
 * Projeção de esgotamento do saldo: ritmo médio das liquidações dos últimos 6 meses completos
 * contra o saldo a executar (valor atualizado menos o liquidado). Só com pelo menos 3 meses com
 * liquidação no período; nada de modelo treinado.
 */
const balanceProjection: Rule = {
  code: 'projecao_esgotamento_saldo',
  origin: 'projecao',
  category: 'financeiro',
  criterion: `Projeção: no ritmo médio de liquidação dos últimos ${PROJECTION_WINDOW_MONTHS} meses completos, o saldo do contrato acaba antes do fim da vigência. Calculada só com pelo menos ${PROJECTION_MIN_MONTHS} meses com liquidação.`,
  needs: 'finance',
  async collect(client, today) {
    const { rows } = await client.query<{
      id: string;
      number: string;
      ends_on: string;
      current_value: string;
      liquidated: string;
      window_total: string;
      months_with_data: number;
      from_month: string;
      to_month: string;
    }>(
      `with w as (
         select (date_trunc('month', $1::date) - make_interval(months => $2::int))::date as from_month,
           (date_trunc('month', $1::date) - interval '1 day')::date as to_month
       ),
       m as (
         select l.contract_id, date_trunc('month', l.liquidated_on) as month,
           sum(l.gross_amount) as amount
         from contracts.liquidations l, w
         where l.status = 'registrada' and l.liquidated_on between w.from_month and w.to_month
         group by 1, 2
       )
       select c.id, c.number, c.ends_on::text, b.current_value::text,
         b.liquidated_amount::text as liquidated, sum(m.amount)::text as window_total,
         count(*)::int as months_with_data, w.from_month::text, w.to_month::text
       from contracts.contracts c
       join contracts.contract_financial_balances b on b.contract_id = c.id
       join m on m.contract_id = c.id
       cross join w
       where c.deleted_at is null and c.status in ('active', 'suspended')
         and c.ends_on is not null and c.ends_on > $1::date
       group by c.id, c.number, c.ends_on, b.current_value, b.liquidated_amount, w.from_month,
         w.to_month
       having count(*) >= $3::int`,
      [today, PROJECTION_WINDOW_MONTHS, PROJECTION_MIN_MONTHS],
    );
    const out: AttentionCandidate[] = [];
    for (const c of rows) {
      const proj = projectBalance({
        windowTotal: Number(c.window_total),
        currentValue: Number(c.current_value),
        liquidated: Number(c.liquidated),
        endsOn: c.ends_on,
        today,
      });
      if (!proj) continue;
      const { monthly, remaining, exhaustion: exhaustionIso, gapDays } = proj;
      out.push({
        subjectKey: `contrato:${c.id}`,
        entityType: 'contrato',
        entityId: c.id,
        contractId: c.id,
        supplierId: null,
        level: remaining <= 0 || gapDays > 90 ? 'alto' : 'moderado',
        title: `Contrato ${c.number}: no ritmo atual, o saldo acaba por volta de ${formatDate(exhaustionIso)}, antes do fim da vigência (${formatDate(c.ends_on)})`,
        evidence: {
          contrato: c.number,
          periodo: { de: c.from_month, ate: c.to_month },
          meses_com_liquidacao: c.months_with_data,
          liquidado_no_periodo: Number(c.window_total),
          media_mensal: Math.round(monthly * 100) / 100,
          valor_atualizado: Number(c.current_value),
          liquidado_total: Number(c.liquidated),
          saldo_a_executar: Math.round(remaining * 100) / 100,
          esgotamento_estimado: exhaustionIso,
          fim_vigencia: c.ends_on,
          formula: `saldo a executar ÷ (liquidado nos últimos ${PROJECTION_WINDOW_MONTHS} meses completos ÷ ${PROJECTION_WINDOW_MONTHS})`,
          limitacao:
            'Supõe o mesmo ritmo de consumo; não considera sazonalidade, reajustes futuros nem medições ainda não liquidadas.',
        },
        suggestion:
          'Confira a execução e, se o ritmo for mantido, avalie o acréscimo por aditivo dentro dos limites legais ou a redução do consumo.',
      });
    }
    return out;
  },
};

/** Concentração de vencimentos: muitos contratos terminando no mesmo mês nos próximos meses. */
const expiryConcentration: Rule = {
  code: 'concentracao_vencimentos',
  origin: 'projecao',
  category: 'governanca',
  criterion: `Projeção: ${CONCENTRATION_MIN_CONTRACTS} ou mais contratos vigentes terminando no mesmo mês, nos próximos ${CONCENTRATION_MONTHS_AHEAD} meses.`,
  async collect(client, today) {
    const { rows } = await client.query<{
      month: string;
      total: number;
      contracts: { id: string; number: string; ends_on: string }[];
    }>(
      `select to_char(date_trunc('month', c.ends_on), 'YYYY-MM') as month, count(*)::int as total,
         json_agg(json_build_object('id', c.id, 'number', c.number, 'ends_on', c.ends_on)
           order by c.ends_on, c.number) as contracts
       from contracts.contracts c
       where c.deleted_at is null and c.status in ('active', 'suspended')
         and c.ends_on >= $1::date
         and c.ends_on < (date_trunc('month', $1::date) + make_interval(months => $2::int + 1))::date
       group by 1 having count(*) >= $3::int`,
      [today, CONCENTRATION_MONTHS_AHEAD, CONCENTRATION_MIN_CONTRACTS],
    );
    return rows.map((r) => {
      const [y, m] = r.month.split('-');
      return {
        subjectKey: `vencimentos:${r.month}`,
        entityType: 'periodo',
        entityId: null,
        contractId: null,
        supplierId: null,
        level: r.total >= CONCENTRATION_MIN_CONTRACTS * 2 ? 'alto' : 'moderado',
        title: `${r.total} contratos terminam em ${m}/${y}`,
        evidence: {
          mes: r.month,
          contratos: r.contracts.map((c) => ({ id: c.id, numero: c.number, fim: c.ends_on })),
          formula: 'contagem de contratos vigentes ou suspensos por mês de fim da vigência',
          limitacao: 'Não considera prorrogações ainda não registradas.',
        },
        suggestion:
          'Distribua a preparação das prorrogações ou novas contratações para não acumular tudo no mesmo mês.',
      };
    });
  },
};

export const ATTENTION_RULES: Rule[] = [
  contractExpiry,
  contractExpired,
  supplierCertificate,
  correctiveActionOverdue,
  invoiceStalled,
  commitmentLow,
  paymentOverdue,
  termLimit,
  balanceProjection,
  expiryConcentration,
];

export interface AttentionSyncResult {
  opened: number;
  updated: number;
  closed: number;
}

/** Sincroniza os pontos de atenção de um órgão (dentro da transação da rotina diária). */
export async function syncAttentionPoints(
  client: PoolClient,
  tenantId: string,
  today: string,
  modules: AttentionModules,
): Promise<AttentionSyncResult> {
  const out: AttentionSyncResult = { opened: 0, updated: 0, closed: 0 };
  for (const rule of ATTENTION_RULES) {
    if (rule.needs && !modules[rule.needs]) continue;
    const found = await rule.collect(client, today);
    const current = new Map(found.map((c) => [c.subjectKey, c]));
    const { rows: open } = await client.query<{ id: string; subject_key: string; level: string }>(
      `select id, subject_key, level from contracts.attention_points
       where rule_code = $1 and status in ('aberto', 'em_tratamento')`,
      [rule.code],
    );
    const openKeys = new Set(open.map((p) => p.subject_key));
    for (const p of open) {
      const c = current.get(p.subject_key);
      if (!c) {
        await client.query(
          `update contracts.attention_points
           set status = 'encerrado_automaticamente', closed_at = now()
           where id = $1`,
          [p.id],
        );
        await event(
          client,
          tenantId,
          p.id,
          'encerrado_automaticamente',
          'A condição deixou de existir.',
        );
        out.closed += 1;
        continue;
      }
      await client.query(
        `update contracts.attention_points
         set level = $2, title = $3, evidence = $4::jsonb, last_seen_on = $5::date
         where id = $1`,
        [p.id, c.level, c.title, JSON.stringify(c.evidence), today],
      );
      if (c.level !== p.level) {
        await event(
          client,
          tenantId,
          p.id,
          'atualizado',
          `Nível passou de ${p.level} para ${c.level}.`,
          {
            before: p.level,
            after: c.level,
          },
        );
        out.updated += 1;
      }
    }
    for (const c of found) {
      if (openKeys.has(c.subjectKey)) continue;
      const { rows: last } = await client.query<{ status: string; level: string }>(
        `select status, level from contracts.attention_points
         where rule_code = $1 and subject_key = $2 order by opened_at desc limit 1`,
        [rule.code, c.subjectKey],
      );
      // descartado com justificativa: não volta enquanto a condição for a mesma
      if (last[0]?.status === 'descartado' && last[0].level === c.level) continue;
      const { rows: ins } = await client.query<{ id: string }>(
        `insert into contracts.attention_points (tenant_id, origin, rule_code, subject_key,
           entity_type, entity_id, contract_id, supplier_id, category, level, title, criterion,
           evidence, suggestion, last_seen_on)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15::date)
         returning id`,
        [
          tenantId,
          rule.origin,
          rule.code,
          c.subjectKey,
          c.entityType,
          c.entityId,
          c.contractId,
          c.supplierId,
          rule.category,
          c.level,
          c.title,
          rule.criterion,
          JSON.stringify(c.evidence),
          c.suggestion,
          today,
        ],
      );
      await event(
        client,
        tenantId,
        ins[0]!.id,
        'aberto',
        last[0]
          ? `Aberto de novo pela rotina diária: a condição continua (o ponto anterior ficou ${last[0].status}).`
          : 'Aberto pela rotina diária.',
      );
      out.opened += 1;
    }
  }
  return out;
}

async function event(
  client: PoolClient,
  tenantId: string,
  pointId: string,
  kind: string,
  note: string,
  data: Record<string, unknown> = {},
) {
  await client.query(
    `insert into contracts.attention_point_events (tenant_id, point_id, kind, note, data)
     values ($1, $2, $3, $4, $5::jsonb)`,
    [tenantId, pointId, kind, note, JSON.stringify(data)],
  );
}
