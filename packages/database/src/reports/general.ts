import type { ReportColumn, ReportQuery, ReportSection } from './finance.js';

/**
 * Central de relatórios (fase 10, §11): relatórios de contratos, execução, documentos e
 * tarefas. Mesma montagem para PDF (worker), XLSX e CSV (API), em seções tabulares. Roda dentro
 * da transação do órgão (RLS forçada); o alcance de quem pediu chega pronto em `contractIds`,
 * `documentIds` e `instanceIds` (nulo quando vê tudo do órgão).
 */

export const GENERAL_REPORT_KINDS = {
  contratos_relacao: 'Relação geral de contratos',
  contratos_situacao: 'Contratos por situação',
  contratos_fornecedor: 'Contratos por fornecedor',
  contratos_unidade: 'Contratos por unidade gestora',
  contratos_modalidade: 'Contratos por modalidade',
  contratos_a_vencer: 'Contratos a vencer',
  contratos_historico: 'Histórico do contrato',
  execucao_medicoes: 'Medições',
  execucao_glosas: 'Glosas',
  execucao_retencoes: 'Retenções',
  documentos_categoria: 'Documentos por categoria',
  documentos_vencidos: 'Documentos vencidos',
  documentos_pendentes: 'Documentos com análise pendente',
  documentos_em_analise: 'Documentos em análise',
  documentos_versoes: 'Versões de documentos',
  documentos_contrato: 'Documentos do contrato',
  tarefas_andamento: 'Tarefas em andamento',
  tarefas_vencidas: 'Tarefas vencidas',
  tarefas_tempo_etapa: 'Tempo médio por etapa',
  tarefas_paradas: 'Processos parados',
  tarefas_concluidas: 'Processos concluídos',
  tarefas_decisoes: 'Aprovações e devoluções',
} as const;
export type GeneralReportKind = keyof typeof GENERAL_REPORT_KINDS;

/** Grupo de cada relatório na central (define também a permissão de leitura exigida). */
export const GENERAL_REPORT_GROUPS: Record<
  GeneralReportKind,
  'contratos' | 'execucao' | 'documentos' | 'tarefas'
> = Object.fromEntries(
  Object.keys(GENERAL_REPORT_KINDS).map((k) => [k, k.split('_')[0]]),
) as Record<GeneralReportKind, 'contratos' | 'execucao' | 'documentos' | 'tarefas'>;

/** Relatórios que exigem um contrato escolhido. */
export const GENERAL_REPORTS_WITH_CONTRACT: GeneralReportKind[] = [
  'contratos_historico',
  'documentos_contrato',
];

export interface GeneralReportRequest {
  kind: GeneralReportKind;
  contractId?: string | null;
  organizationId?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  /** Dias para "a vencer" e para "parados". */
  days?: number | null;
  contractIds?: string[] | null;
  documentIds?: string[] | null;
  instanceIds?: string[] | null;
}

export interface GeneralReportData {
  facts: [string, string][];
  sections: ReportSection[];
  organizationId: string | null;
}

export const GENERAL_REPORT_NOTICE =
  'Relatório gerado a partir dos registros do NexContratos, com o alcance de acesso de quem o ' +
  'pediu. Conferência pelo código de verificação.';

const col = (label: string, kind: ReportColumn['kind'] = 'text'): ReportColumn => ({ label, kind });
const cells = (row: (string | number | null | undefined)[]) => row.map((v) => v ?? null);
const brDate = (d?: string | null) => (d ? d.split('-').reverse().join('/') : '…');

const STATUS: Record<string, string> = {
  draft: 'Rascunho',
  active: 'Vigente',
  suspended: 'Suspenso',
  closed: 'Encerrado',
  terminated: 'Rescindido',
  cancelled: 'Cancelado',
};
const label = (map: Record<string, string>, v: string | null) => (v ? (map[v] ?? v) : null);

const TODAY = `(now() at time zone 'America/Sao_Paulo')::date`;

/** Monta cláusulas com parâmetros posicionais. */
class Where {
  parts: string[] = [];
  constructor(public params: unknown[] = []) {}
  add(clause: string, ...values: unknown[]) {
    let text = clause;
    for (const v of values) {
      this.params.push(v);
      text = text.replace('?', `$${this.params.length}`);
    }
    this.parts.push(text);
    return this;
  }
  ids(column: string, ids: string[] | null | undefined) {
    if (ids) this.add(`${column} = any(?::uuid[])`, `{${ids.join(',')}}`);
    return this;
  }
  period(column: string, r: GeneralReportRequest) {
    if (r.periodStart) this.add(`${column} >= ?::date`, r.periodStart);
    if (r.periodEnd) this.add(`${column} <= ?::date`, r.periodEnd);
    return this;
  }
  get sql() {
    return this.parts.length ? this.parts.join(' and ') : 'true';
  }
}

function contractWhere(r: GeneralReportRequest): Where {
  const w = new Where().add('c.deleted_at is null').ids('c.id', r.contractIds);
  if (r.organizationId) w.add('c.organization_id = ?::uuid', r.organizationId);
  if (r.contractId) w.add('c.id = ?::uuid', r.contractId);
  if (r.periodStart) w.add('(c.ends_on is null or c.ends_on >= ?::date)', r.periodStart);
  if (r.periodEnd) w.add('(c.starts_on is null or c.starts_on <= ?::date)', r.periodEnd);
  return w;
}

// ---------------------------------------------------------------------------------------------
// Contratos

const CONTRACT_FROM = `
  from contracts.contracts c
  join contracts.suppliers s on s.id = c.supplier_id
  join core.organizations o on o.id = c.organization_id
  left join core.organizational_units u on u.id = c.managing_unit_id
  left join contracts.contract_values v on v.contract_id = c.id`;

async function contractList(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection> {
  const w = contractWhere(r);
  const rows = await q<Record<string, string | null>>(
    `select c.number, c.object, s.name as supplier, o.name as organization, u.name as unit,
       c.status, c.bidding_modality, c.starts_on::text, c.ends_on::text,
       c.global_value::text, coalesce(v.current_value, c.global_value)::text as current_value
     ${CONTRACT_FROM} where ${w.sql} order by c.year desc nulls last, c.number`,
    w.params,
  );
  return {
    title: 'Contratos',
    columns: [
      col('Número'),
      col('Objeto'),
      col('Fornecedor'),
      col('Entidade'),
      col('Unidade gestora'),
      col('Situação'),
      col('Modalidade'),
      col('Início', 'date'),
      col('Fim', 'date'),
      col('Valor global', 'money'),
      col('Valor atual', 'money'),
    ],
    rows: rows.map((x) =>
      cells([
        x.number,
        x.object,
        x.supplier,
        x.organization,
        x.unit,
        label(STATUS, x.status ?? null),
        x.bidding_modality,
        x.starts_on,
        x.ends_on,
        x.global_value,
        x.current_value,
      ]),
    ),
    empty: 'Nenhum contrato no filtro.',
  };
}

async function contractGrouped(
  q: ReportQuery,
  r: GeneralReportRequest,
  title: string,
  keyLabel: string,
  key: string,
  translate?: Record<string, string>,
): Promise<ReportSection> {
  const w = contractWhere(r);
  const rows = await q<{ k: string | null; n: number; total: string; current: string }>(
    `select ${key} as k, count(*)::int as n, coalesce(sum(c.global_value), 0)::text as total,
       coalesce(sum(coalesce(v.current_value, c.global_value)), 0)::text as current
     ${CONTRACT_FROM} where ${w.sql} group by 1 order by count(*) desc, 1`,
    w.params,
  );
  return {
    title,
    columns: [
      col(keyLabel),
      col('Contratos', 'number'),
      col('Valor global', 'money'),
      col('Valor atual', 'money'),
    ],
    rows: rows.map((x) =>
      cells([
        translate ? label(translate, x.k) : (x.k ?? 'Não informado'),
        x.n,
        x.total,
        x.current,
      ]),
    ),
    empty: 'Nenhum contrato no filtro.',
  };
}

async function contractsExpiring(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection> {
  const days = r.days ?? 90;
  const w = contractWhere({ ...r, periodStart: null, periodEnd: null })
    .add(`c.status in ('active', 'suspended')`)
    .add(`c.ends_on between ${TODAY} and ${TODAY} + ?::int`, days);
  const rows = await q<Record<string, string | number | null>>(
    `select c.number, c.object, s.name as supplier, u.name as unit, c.ends_on::text,
       (c.ends_on - ${TODAY})::int as days_left,
       coalesce(v.current_value, c.global_value)::text as current_value
     ${CONTRACT_FROM} where ${w.sql} order by c.ends_on, c.number`,
    w.params,
  );
  return {
    title: `Vencendo nos próximos ${days} dias`,
    columns: [
      col('Número'),
      col('Objeto'),
      col('Fornecedor'),
      col('Unidade gestora'),
      col('Fim', 'date'),
      col('Dias restantes', 'number'),
      col('Valor atual', 'money'),
    ],
    rows: rows.map((x) =>
      cells([x.number, x.object, x.supplier, x.unit, x.ends_on, x.days_left, x.current_value]),
    ),
    empty: 'Nenhum contrato vence no período.',
  };
}

async function contractHistory(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection> {
  const w = new Where()
    .add('e.contract_id = ?::uuid', r.contractId)
    .ids('e.contract_id', r.contractIds);
  if (r.periodStart)
    w.add(`(e.occurred_at at time zone 'America/Sao_Paulo')::date >= ?::date`, r.periodStart);
  if (r.periodEnd)
    w.add(`(e.occurred_at at time zone 'America/Sao_Paulo')::date <= ?::date`, r.periodEnd);
  const rows = await q<{ at: string; description: string; actor: string | null }>(
    `select to_char(e.occurred_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') as at,
       e.description, u.full_name as actor
     from contracts.contract_events e left join core.users u on u.id = e.actor_user_id
     where ${w.sql} order by e.occurred_at`,
    w.params,
  );
  return {
    title: 'Linha do tempo',
    columns: [col('Data e hora'), col('Evento'), col('Por')],
    rows: rows.map((x) => cells([x.at, x.description, x.actor])),
    empty: 'Nenhum evento registrado no período.',
  };
}

// ---------------------------------------------------------------------------------------------
// Execução

const MEASUREMENT_STATUS: Record<string, string> = {
  rascunho: 'Rascunho',
  registrada: 'Registrada',
  atestada: 'Atestada',
  devolvida: 'Devolvida',
  cancelada: 'Cancelada',
};

async function measurements(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection> {
  const w = contractWhere({ ...r, periodStart: null, periodEnd: null }).period('m.period_end', r);
  const rows = await q<Record<string, string | null>>(
    `select c.number as contract, m.number || '/' || m.year as code, m.period_start::text,
       m.period_end::text, m.status,
       (select coalesce(sum(mv.amount), 0) from contracts.measurement_valuations mv
         where mv.measurement_id = m.id)::text as amount
     from contracts.contract_measurements m join contracts.contracts c on c.id = m.contract_id
     where ${w.sql} order by m.period_end desc, c.number`,
    w.params,
  );
  return {
    title: 'Medições',
    columns: [
      col('Contrato'),
      col('Medição'),
      col('Início', 'date'),
      col('Fim', 'date'),
      col('Situação'),
      col('Valor medido', 'money'),
    ],
    rows: rows.map((x) =>
      cells([
        x.contract,
        x.code,
        x.period_start,
        x.period_end,
        label(MEASUREMENT_STATUS, x.status ?? null),
        x.amount,
      ]),
    ),
    empty: 'Nenhuma medição no período.',
  };
}

async function glosas(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection> {
  const w = contractWhere({ ...r, periodStart: null, periodEnd: null }).period(
    `(g.created_at at time zone 'America/Sao_Paulo')::date`,
    r,
  );
  const rows = await q<Record<string, string | null>>(
    `select c.number as contract, g.number || '/' || g.year as code, g.reason, g.status,
       g.amount::text, g.effective_amount::text
     from contracts.glosas g join contracts.contracts c on c.id = g.contract_id
     where ${w.sql} order by g.created_at desc`,
    w.params,
  );
  return {
    title: 'Glosas',
    columns: [
      col('Contrato'),
      col('Glosa'),
      col('Motivo'),
      col('Situação'),
      col('Valor', 'money'),
      col('Valor efetivo', 'money'),
    ],
    rows: rows.map((x) =>
      cells([x.contract, x.code, x.reason, x.status, x.amount, x.effective_amount]),
    ),
    empty: 'Nenhuma glosa no período.',
  };
}

async function withholdings(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection[]> {
  const w = contractWhere({ ...r, periodStart: null, periodEnd: null }).period('wh.withheld_on', r);
  const rows = await q<Record<string, string | null>>(
    `select c.number as contract, wt.name as kind, wh.withheld_on::text, wh.base_amount::text,
       wh.rate::text, wh.amount::text, l.document_number
     from contracts.withholdings wh
     join contracts.contracts c on c.id = wh.contract_id
     join contracts.withholding_types wt on wt.id = wh.withholding_type_id
     join contracts.liquidations l on l.id = wh.liquidation_id
     where ${w.sql} order by wh.withheld_on desc, c.number`,
    w.params,
  );
  const totals = await q<{ kind: string; n: number; total: string }>(
    `select wt.name as kind, count(*)::int as n, sum(wh.amount)::text as total
     from contracts.withholdings wh
     join contracts.contracts c on c.id = wh.contract_id
     join contracts.withholding_types wt on wt.id = wh.withholding_type_id
     where ${w.sql} group by 1 order by 1`,
    w.params,
  );
  return [
    {
      title: 'Totais por tipo',
      columns: [col('Tipo'), col('Retenções', 'number'), col('Total', 'money')],
      rows: totals.map((x) => cells([x.kind, x.n, x.total])),
      empty: 'Nenhuma retenção no período.',
    },
    {
      title: 'Retenções',
      columns: [
        col('Contrato'),
        col('Tipo'),
        col('Data', 'date'),
        col('Base', 'money'),
        col('Alíquota (%)'),
        col('Valor', 'money'),
        col('Liquidação'),
      ],
      rows: rows.map((x) =>
        cells([
          x.contract,
          x.kind,
          x.withheld_on,
          x.base_amount,
          x.rate,
          x.amount,
          x.document_number,
        ]),
      ),
      empty: 'Nenhuma retenção no período.',
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Documentos

const REVIEW: Record<string, string> = {
  nao_submetido: 'Não submetido',
  pendente: 'Pendente',
  em_analise: 'Em análise',
  aprovado: 'Aprovado',
  aprovado_ressalvas: 'Aprovado com ressalvas',
  rejeitado: 'Rejeitado',
  complementacao: 'Complementação',
};

function documentWhere(r: GeneralReportRequest): Where {
  const w = new Where().ids('i.id', r.documentIds);
  if (r.contractId) w.add('i.contract_id = ?::uuid', r.contractId);
  if (r.organizationId) {
    w.add(
      `(i.organizational_unit_id in (select id from core.organizational_units where organization_id = ?::uuid)
        or i.contract_id in (select id from contracts.contracts where organization_id = ?::uuid))`,
      r.organizationId,
      r.organizationId,
    );
  }
  return w;
}

const DOC_FROM = `
  from contracts.document_index i
  left join contracts.document_categories dc on dc.id = i.category_id
  left join contracts.contracts c on c.id = i.contract_id`;

async function documentList(
  q: ReportQuery,
  r: GeneralReportRequest,
  title: string,
  extra: (w: Where) => void,
  empty: string,
): Promise<ReportSection> {
  const w = documentWhere(r).add('i.is_current');
  extra(w);
  const rows = await q<Record<string, string | number | null>>(
    `select i.protocol, i.title, dc.name as category, c.number as contract,
       i.document_date::text, i.valid_until::text, i.review_status, i.version
     ${DOC_FROM} where ${w.sql} order by i.document_date desc nulls last, i.title
     limit 5000`,
    w.params,
  );
  return {
    title,
    columns: [
      col('Protocolo'),
      col('Título'),
      col('Categoria'),
      col('Contrato'),
      col('Data', 'date'),
      col('Validade', 'date'),
      col('Análise'),
      col('Versão', 'number'),
    ],
    rows: rows.map((x) =>
      cells([
        x.protocol,
        x.title,
        x.category,
        x.contract,
        x.document_date,
        x.valid_until,
        label(REVIEW, x.review_status as string | null),
        x.version,
      ]),
    ),
    empty,
  };
}

async function documentsByCategory(
  q: ReportQuery,
  r: GeneralReportRequest,
): Promise<ReportSection> {
  const w = documentWhere(r)
    .add('i.is_current')
    .period('coalesce(i.document_date, i.received_on)', r);
  const rows = await q<{ category: string | null; n: number; expired: number; pending: number }>(
    `select dc.name as category, count(*)::int as n,
       count(*) filter (where i.valid_until < ${TODAY})::int as expired,
       count(*) filter (where i.review_status in ('pendente', 'em_analise', 'complementacao'))::int as pending
     ${DOC_FROM} where ${w.sql} group by 1 order by count(*) desc, 1`,
    w.params,
  );
  return {
    title: 'Documentos por categoria',
    columns: [
      col('Categoria'),
      col('Documentos', 'number'),
      col('Vencidos', 'number'),
      col('Análise pendente', 'number'),
    ],
    rows: rows.map((x) => cells([x.category ?? 'Sem categoria', x.n, x.expired, x.pending])),
    empty: 'Nenhum documento no filtro.',
  };
}

async function documentVersions(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection> {
  const w = documentWhere(r).period(`(i.created_at at time zone 'America/Sao_Paulo')::date`, r);
  const rows = await q<Record<string, string | number | null>>(
    `select i.protocol, i.title, i.version, i.is_current,
       to_char(i.created_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') as at,
       u.full_name as by
     from contracts.document_index i left join core.users u on u.id = i.created_by
     where ${w.sql} and i.chain_id in (
       select chain_id from contracts.document_index group by chain_id having count(*) > 1)
     order by i.chain_id, i.version limit 5000`,
    w.params,
  );
  return {
    title: 'Documentos com mais de uma versão',
    columns: [
      col('Protocolo'),
      col('Título'),
      col('Versão', 'number'),
      col('Atual'),
      col('Registrada em'),
      col('Por'),
    ],
    rows: rows.map((x) =>
      cells([x.protocol, x.title, x.version, x.is_current ? 'Sim' : 'Não', x.at, x.by]),
    ),
    empty: 'Nenhum documento com versões no filtro.',
  };
}

// ---------------------------------------------------------------------------------------------
// Tarefas (fluxo genérico e fluxos especializados)

function instanceWhere(r: GeneralReportRequest, alias = 'w'): Where {
  const w = new Where().ids(`${alias}.id`, r.instanceIds);
  if (r.organizationId) {
    w.add(
      `${alias}.organizational_unit_id in (select id from core.organizational_units where organization_id = ?::uuid)`,
      r.organizationId,
    );
  }
  return w;
}

async function openTasks(
  q: ReportQuery,
  r: GeneralReportRequest,
  overdueOnly: boolean,
): Promise<ReportSection> {
  const w = instanceWhere(r).add(
    `t.status in ('pendente', 'em_andamento', 'aguardando_complementacao')`,
  );
  if (overdueOnly) w.add(`t.due_on < ${TODAY}`);
  const rows = await q<Record<string, string | number | null>>(
    `select w.number, w.title, s.name as stage, t.status,
       coalesce(au.full_name, ro.name, ou.name) as assignee, cu.full_name as claimed,
       t.due_on::text, (${TODAY} - t.due_on)::int as late
     from contracts.workflow_tasks t
     join contracts.workflow_instances w on w.id = t.instance_id
     join contracts.workflow_stages s on s.id = t.stage_id
     left join core.memberships am on am.id = t.assignee_membership_id
     left join core.users au on au.id = am.user_id
     left join core.roles ro on ro.id = t.assignee_role_id
     left join core.organizational_units ou on ou.id = t.assignee_unit_id
     left join core.memberships cm on cm.id = t.claimed_by_membership_id
     left join core.users cu on cu.id = cm.user_id
     where ${w.sql} order by t.due_on nulls last, w.number`,
    w.params,
  );
  return {
    title: overdueOnly ? 'Tarefas vencidas' : 'Tarefas em andamento',
    columns: [
      col('Processo'),
      col('Assunto'),
      col('Etapa'),
      col('Situação'),
      col('Responsável'),
      col('Assumida por'),
      col('Prazo', 'date'),
      col('Dias de atraso', 'number'),
    ],
    rows: rows.map((x) =>
      cells([
        x.number,
        x.title,
        x.stage,
        x.status,
        x.assignee,
        x.claimed,
        x.due_on,
        typeof x.late === 'number' && x.late > 0 ? x.late : null,
      ]),
    ),
    empty: overdueOnly ? 'Nenhuma tarefa vencida.' : 'Nenhuma tarefa em andamento.',
  };
}

async function stageTimes(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection[]> {
  const w = instanceWhere(r)
    .add('t.decided_at is not null')
    .period(`(t.decided_at at time zone 'America/Sao_Paulo')::date`, r);
  const generic = await q<{ flow: string; stage: string; n: number; avg: string; max: string }>(
    `select d.name as flow, s.name as stage, count(*)::int as n,
       round(avg(extract(epoch from t.decided_at - t.created_at) / 86400)::numeric, 1)::text as avg,
       round(max(extract(epoch from t.decided_at - t.created_at) / 86400)::numeric, 1)::text as max
     from contracts.workflow_tasks t
     join contracts.workflow_instances w on w.id = t.instance_id
     join contracts.workflow_definitions d on d.id = w.definition_id
     join contracts.workflow_stages s on s.id = t.stage_id
     where ${w.sql} group by 1, 2, s.position order by 1, s.position`,
    w.params,
  );
  // Fluxos especializados: tempo entre um encaminhamento e o seguinte, por etapa.
  const cw = contractWhere({ ...r, periodStart: null, periodEnd: null }).period(
    `(x.created_at at time zone 'America/Sao_Paulo')::date`,
    r,
  );
  const changes = await q<{ stage: string; n: number; avg: string }>(
    `select x.step_code as stage, count(*)::int as n,
       round(avg(extract(epoch from x.next_at - x.created_at) / 86400)::numeric, 1)::text as avg
     from (select st.*, lead(st.created_at) over (partition by st.change_id order by st.created_at)
             as next_at
           from contracts.contract_change_steps st
           where st.action in ('encaminhamento', 'devolucao')) x
     join contracts.contracts c on c.id = x.contract_id
     where x.next_at is not null and x.step_code is not null and ${cw.sql}
     group by 1 order by 1`,
    cw.params,
  );
  return [
    {
      title: 'Fluxo genérico',
      columns: [
        col('Modelo'),
        col('Etapa'),
        col('Tarefas decididas', 'number'),
        col('Média (dias)'),
        col('Máximo (dias)'),
      ],
      rows: generic.map((x) => cells([x.flow, x.stage, x.n, x.avg, x.max])),
      empty: 'Nenhuma tarefa decidida no período.',
    },
    {
      title: 'Alterações contratuais',
      columns: [col('Etapa'), col('Passagens', 'number'), col('Média (dias)')],
      rows: changes.map((x) => cells([x.stage, x.n, x.avg])),
      empty: 'Nenhuma etapa concluída no período.',
    },
  ];
}

async function stalled(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection[]> {
  const days = r.days ?? 15;
  const w = instanceWhere(r)
    .add(`w.status in ('em_andamento', 'aguardando_complementacao', 'suspensa')`)
    .add(
      `coalesce((select max(e.created_at) from contracts.workflow_events e where e.instance_id = w.id), w.created_at)
        < now() - make_interval(days => ?::int)`,
      days,
    );
  const generic = await q<Record<string, string | number | null>>(
    `select w.number, w.title, s.name as stage, w.status,
       (${TODAY} - (coalesce((select max(e.created_at) from contracts.workflow_events e
         where e.instance_id = w.id), w.created_at) at time zone 'America/Sao_Paulo')::date)::int as idle
     from contracts.workflow_instances w
     left join contracts.workflow_stages s on s.id = w.current_stage_id
     where ${w.sql} order by idle desc`,
    w.params,
  );
  const cw = contractWhere({ ...r, periodStart: null, periodEnd: null })
    .add(
      `ch.status in ('solicitada', 'em_instrucao', 'aguardando_documentos', 'aguardando_decisao')`,
    )
    .add(
      `coalesce((select max(st.created_at) from contracts.contract_change_steps st where st.change_id = ch.id), ch.created_at)
        < now() - make_interval(days => ?::int)`,
      days,
    );
  const changes = await q<Record<string, string | number | null>>(
    `select ch.number || '/' || ch.year as code, c.number as contract, ch.current_step, ch.status,
       (${TODAY} - (coalesce((select max(st.created_at) from contracts.contract_change_steps st
         where st.change_id = ch.id), ch.created_at) at time zone 'America/Sao_Paulo')::date)::int as idle
     from contracts.contract_changes ch join contracts.contracts c on c.id = ch.contract_id
     where ${cw.sql} order by idle desc`,
    cw.params,
  );
  return [
    {
      title: `Fluxo genérico sem movimentação há mais de ${days} dias`,
      columns: [
        col('Processo'),
        col('Assunto'),
        col('Etapa'),
        col('Situação'),
        col('Dias parado', 'number'),
      ],
      rows: generic.map((x) => cells([x.number, x.title, x.stage, x.status, x.idle])),
      empty: 'Nenhum processo parado.',
    },
    {
      title: `Alterações sem movimentação há mais de ${days} dias`,
      columns: [
        col('Pedido'),
        col('Contrato'),
        col('Etapa'),
        col('Situação'),
        col('Dias parado', 'number'),
      ],
      rows: changes.map((x) => cells([x.code, x.contract, x.current_step, x.status, x.idle])),
      empty: 'Nenhum pedido parado.',
    },
  ];
}

async function finished(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection> {
  const w = instanceWhere(r)
    .add(`w.status in ('aprovada', 'rejeitada', 'cancelada')`)
    .period(`(coalesce(w.finished_at, w.updated_at) at time zone 'America/Sao_Paulo')::date`, r);
  const rows = await q<Record<string, string | number | null>>(
    `select w.number, w.title, d.name as flow, w.status,
       to_char(w.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as started,
       to_char(coalesce(w.finished_at, w.updated_at) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as ended,
       round((extract(epoch from coalesce(w.finished_at, w.updated_at) - w.created_at) / 86400)::numeric, 1)::text as days
     from contracts.workflow_instances w join contracts.workflow_definitions d on d.id = w.definition_id
     where ${w.sql} order by ended desc`,
    w.params,
  );
  return {
    title: 'Processos concluídos',
    columns: [
      col('Processo'),
      col('Assunto'),
      col('Modelo'),
      col('Resultado'),
      col('Início', 'date'),
      col('Fim', 'date'),
      col('Duração (dias)'),
    ],
    rows: rows.map((x) => cells([x.number, x.title, x.flow, x.status, x.started, x.ended, x.days])),
    empty: 'Nenhum processo concluído no período.',
  };
}

async function decisions(q: ReportQuery, r: GeneralReportRequest): Promise<ReportSection[]> {
  const w = instanceWhere(r)
    .add('t.outcome is not null')
    .period(`(t.decided_at at time zone 'America/Sao_Paulo')::date`, r);
  const totals = await q<{ outcome: string; n: number }>(
    `select t.outcome, count(*)::int as n
     from contracts.workflow_tasks t join contracts.workflow_instances w on w.id = t.instance_id
     where ${w.sql} group by 1 order by 1`,
    w.params,
  );
  const rows = await q<Record<string, string | null>>(
    `select w.number, s.name as stage, t.outcome, u.full_name as by,
       to_char(t.decided_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') as at, t.justification
     from contracts.workflow_tasks t
     join contracts.workflow_instances w on w.id = t.instance_id
     join contracts.workflow_stages s on s.id = t.stage_id
     left join core.users u on u.id = t.decided_by
     where ${w.sql} order by t.decided_at desc limit 5000`,
    w.params,
  );
  const OUT: Record<string, string> = {
    aprovar: 'Aprovação',
    rejeitar: 'Rejeição',
    devolver: 'Devolução',
    complementar: 'Pedido de complementação',
  };
  return [
    {
      title: 'Totais',
      columns: [col('Resultado'), col('Decisões', 'number')],
      rows: totals.map((x) => cells([label(OUT, x.outcome), x.n])),
      empty: 'Nenhuma decisão no período.',
    },
    {
      title: 'Decisões',
      columns: [
        col('Processo'),
        col('Etapa'),
        col('Resultado'),
        col('Por'),
        col('Em'),
        col('Justificativa'),
      ],
      rows: rows.map((x) =>
        cells([x.number, x.stage, label(OUT, x.outcome ?? null), x.by, x.at, x.justification]),
      ),
      empty: 'Nenhuma decisão no período.',
    },
  ];
}

// ---------------------------------------------------------------------------------------------

const MODALITY: Record<string, string> = {
  pregao: 'Pregão',
  concorrencia: 'Concorrência',
  concurso: 'Concurso',
  leilao: 'Leilão',
  dialogo_competitivo: 'Diálogo competitivo',
};

/** Monta os dados do relatório pedido. */
export async function buildGeneralReport(
  q: ReportQuery,
  r: GeneralReportRequest,
): Promise<GeneralReportData> {
  const facts: [string, string][] = [];
  let organizationId = r.organizationId ?? null;
  if (r.contractId) {
    const c = (
      await q<{ number: string; supplier: string; organization_id: string }>(
        `select c.number, s.name as supplier, c.organization_id from contracts.contracts c
         join contracts.suppliers s on s.id = c.supplier_id where c.id = $1`,
        [r.contractId],
      )
    )[0];
    if (c) {
      facts.push(['Contrato', `${c.number} · ${c.supplier}`]);
      organizationId ??= c.organization_id;
    }
  }
  if (r.organizationId) {
    const o = (
      await q<{ name: string }>('select name from core.organizations where id = $1', [
        r.organizationId,
      ])
    )[0];
    if (o) facts.push(['Entidade', o.name]);
  }
  if (r.periodStart || r.periodEnd)
    facts.push(['Período', `${brDate(r.periodStart)} a ${brDate(r.periodEnd)}`]);
  if (r.contractIds || r.documentIds || r.instanceIds) {
    facts.push(['Alcance', 'Somente registros visíveis a quem pediu']);
  }

  let sections: ReportSection[];
  switch (r.kind) {
    case 'contratos_relacao':
      sections = [await contractList(q, r)];
      break;
    case 'contratos_situacao':
      sections = [await contractGrouped(q, r, 'Por situação', 'Situação', 'c.status', STATUS)];
      break;
    case 'contratos_fornecedor':
      sections = [await contractGrouped(q, r, 'Por fornecedor', 'Fornecedor', 's.name')];
      break;
    case 'contratos_unidade':
      sections = [await contractGrouped(q, r, 'Por unidade gestora', 'Unidade gestora', 'u.name')];
      break;
    case 'contratos_modalidade':
      sections = [
        await contractGrouped(
          q,
          r,
          'Por modalidade',
          'Modalidade',
          `coalesce(c.bidding_modality, c.procurement_origin)`,
          {
            ...MODALITY,
            dispensa: 'Dispensa',
            inexigibilidade: 'Inexigibilidade',
          },
        ),
      ];
      break;
    case 'contratos_a_vencer':
      sections = [await contractsExpiring(q, r)];
      break;
    case 'contratos_historico':
      sections = [await contractHistory(q, r)];
      break;
    case 'execucao_medicoes':
      sections = [await measurements(q, r)];
      break;
    case 'execucao_glosas':
      sections = [await glosas(q, r)];
      break;
    case 'execucao_retencoes':
      sections = await withholdings(q, r);
      break;
    case 'documentos_categoria':
      sections = [await documentsByCategory(q, r)];
      break;
    case 'documentos_vencidos':
      sections = [
        await documentList(
          q,
          r,
          'Documentos vencidos',
          (w) => w.add(`i.valid_until < ${TODAY}`),
          'Nenhum documento vencido.',
        ),
      ];
      break;
    case 'documentos_pendentes':
      sections = [
        await documentList(
          q,
          r,
          'Análise pendente',
          (w) => w.add(`i.review_status = 'pendente'`),
          'Nenhum documento pendente.',
        ),
      ];
      break;
    case 'documentos_em_analise':
      sections = [
        await documentList(
          q,
          r,
          'Em análise',
          (w) => w.add(`i.review_status = 'em_analise'`),
          'Nenhum documento em análise.',
        ),
      ];
      break;
    case 'documentos_versoes':
      sections = [await documentVersions(q, r)];
      break;
    case 'documentos_contrato':
      sections = [
        await documentList(
          q,
          r,
          'Documentos do contrato',
          (w) => w.period('coalesce(i.document_date, i.received_on)', r),
          'Nenhum documento do contrato.',
        ),
      ];
      break;
    case 'tarefas_andamento':
      sections = [await openTasks(q, r, false)];
      break;
    case 'tarefas_vencidas':
      sections = [await openTasks(q, r, true)];
      break;
    case 'tarefas_tempo_etapa':
      sections = await stageTimes(q, r);
      break;
    case 'tarefas_paradas':
      sections = await stalled(q, r);
      break;
    case 'tarefas_concluidas':
      sections = [await finished(q, r)];
      break;
    case 'tarefas_decisoes':
      sections = await decisions(q, r);
      break;
  }
  if (!organizationId) {
    organizationId =
      (
        await q<{ id: string }>('select id from core.organizations order by created_at limit 1', [])
      )[0]?.id ?? null;
  }
  return { facts, sections, organizationId };
}

/** Módulo e permissão de leitura da área de cada relatório da central. */
export const GENERAL_REPORT_REQUIREMENTS: Record<
  GeneralReportKind,
  { module: string; permission: string }
> = Object.fromEntries(
  (Object.keys(GENERAL_REPORT_KINDS) as GeneralReportKind[]).map((kind) => {
    const group = kind.split('_')[0];
    const req =
      kind === 'execucao_medicoes'
        ? { module: 'contracts.inspection', permission: 'contracts:inspection:read' }
        : group === 'execucao'
          ? { module: 'contracts.finance', permission: 'contracts:finance:read' }
          : group === 'documentos'
            ? { module: 'contracts.documents', permission: 'contracts:document:read' }
            : group === 'tarefas'
              ? { module: 'contracts.workflows', permission: 'contracts:workflow:read' }
              : { module: 'contracts.core', permission: 'contracts:contract:read' };
    return [kind, req];
  }),
) as Record<GeneralReportKind, { module: string; permission: string }>;

/** Lê a área: contratos aceitam também a leitura só dos designados. */
export const canReadArea = (permission: string, permissions: Set<string>) =>
  permission === 'contracts:contract:read'
    ? permissions.has(permission) || permissions.has('contracts:contract:read_assigned')
    : permissions.has(permission);
