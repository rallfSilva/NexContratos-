/**
 * Dados dos relatórios financeiros (fase 06). A mesma montagem serve ao PDF (worker) e à planilha
 * XLSX (API): cada relatório é uma lista de seções tabulares, com valores em texto decimal (nunca
 * `Number` para dinheiro). Roda dentro da transação do órgão (RLS forçada); a visibilidade de quem
 * pediu chega pronta em `contractIds`.
 */

export const FINANCE_REPORT_KINDS = {
  financeiro_contrato: 'Resumo financeiro do contrato',
  financeiro_empenhos: 'Empenhos e movimentações',
  financeiro_notas: 'Notas fiscais',
  financeiro_liquidacoes: 'Liquidações, retenções e glosas',
  financeiro_pagamentos: 'Pagamentos e fila em ordem cronológica',
  financeiro_execucao: 'Execução financeira consolidada',
} as const;
export type FinanceReportKind = keyof typeof FINANCE_REPORT_KINDS;

export interface FinanceReportRequest {
  kind: FinanceReportKind;
  contractId?: string | null;
  organizationId?: string | null;
  year?: number | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  /** Contratos visíveis a quem pediu; `null` quando vê todos os do órgão. */
  contractIds?: string[] | null;
}

export type ColumnKind = 'text' | 'money' | 'date' | 'number';
export interface ReportColumn {
  label: string;
  kind: ColumnKind;
}
export interface ReportSection {
  title: string;
  columns: ReportColumn[];
  rows: (string | number | null)[][];
  empty: string;
  note?: string;
}
export interface FinanceReportData {
  /** Pares rótulo/valor do cabeçalho (filtros e totais). */
  facts: [string, string][];
  sections: ReportSection[];
  /** Entidade usada no timbre. */
  organizationId: string | null;
}

export type ReportQuery = <T>(text: string, params: unknown[]) => Promise<T[]>;

export const FINANCE_REPORT_NOTICE =
  'Registros de acompanhamento da execução financeira no NexContratos. Não substituem os ' +
  'demonstrativos do sistema contábil oficial, onde empenho, liquidação e pagamento são feitos.';

/** Normaliza a linha: ausente vira nulo. */
const cells = (row: (string | number | null | undefined)[]) => row.map((v) => v ?? null);

const col = (label: string, kind: ColumnKind = 'text'): ReportColumn => ({ label, kind });

const LABEL: Record<string, string> = {
  ordinario: 'Ordinário',
  estimativo: 'Estimativo',
  global: 'Global',
  nao_inscrito: 'Não inscrito',
  processado: 'RP processado',
  nao_processado: 'RP não processado',
  inicial: 'Valor inicial',
  reforco: 'Reforço',
  anulacao_parcial: 'Anulação parcial',
  anulacao_total: 'Anulação total',
  estorno: 'Estorno',
  ativo: 'Ativo',
  liquidado: 'Liquidado',
  anulado: 'Anulado',
  recebida: 'Recebida',
  em_conferencia: 'Em conferência',
  aguardando_atesto: 'Aguardando atesto',
  aguardando_correcao: 'Aguardando correção',
  atestada: 'Atestada',
  rejeitada: 'Rejeitada',
  cancelada: 'Cancelada',
  sem_liquidacao: 'Sem liquidação',
  parcialmente_liquidada: 'Parcialmente liquidada',
  liquidada: 'Liquidada',
  parcialmente_paga: 'Parcialmente paga',
  paga: 'Paga',
  registrada: 'Registrada',
  estornada: 'Estornada',
  registrado: 'Registrado',
  estornado: 'Estornado',
  proposta: 'Proposta',
  em_analise: 'Em análise',
  efetivada: 'Efetivada',
  indeferida: 'Indeferida',
  contestada: 'Contestada',
  mantida: 'Mantida',
  revertida: 'Revertida',
};
const label = (v: string | null | undefined) => (v ? (LABEL[v] ?? v) : null);

/** Filtro comum dos contratos (alias `c`), com parâmetros a partir de `$1`. */
function contractFilter(r: FinanceReportRequest): { where: string; params: unknown[] } {
  const ids = r.contractIds ? `{${r.contractIds.join(',')}}` : null;
  return {
    where: `c.deleted_at is null
      and ($1::uuid is null or c.id = $1::uuid)
      and ($2::uuid is null or c.organization_id = $2::uuid)
      and ($3::uuid[] is null or c.id = any($3::uuid[]))`,
    params: [r.contractId ?? null, r.organizationId ?? null, ids],
  };
}

/** Período sobre uma coluna de data, com os próximos parâmetros. */
function period(column: string, r: FinanceReportRequest, params: unknown[]): string {
  const parts: string[] = [];
  if (r.periodStart) {
    params.push(r.periodStart);
    parts.push(`${column} >= $${params.length}::date`);
  }
  if (r.periodEnd) {
    params.push(r.periodEnd);
    parts.push(`${column} <= $${params.length}::date`);
  }
  return parts.length ? ` and ${parts.join(' and ')}` : '';
}

function year(column: string, r: FinanceReportRequest, params: unknown[]): string {
  if (!r.year) return '';
  params.push(r.year);
  return ` and ${column} = $${params.length}::int`;
}

async function balanceSection(q: ReportQuery, r: FinanceReportRequest): Promise<ReportSection> {
  const f = contractFilter(r);
  const rows = await q<Record<string, string>>(
    `select c.number, s.name as supplier, b.current_value::text as current_value,
       b.committed_amount::text as committed, b.attested_amount::text as attested,
       b.glosa_amount::text as glosa, b.liquidated_amount::text as liquidated,
       b.withheld_amount::text as withheld, b.paid_amount::text as paid,
       b.to_liquidate_amount::text as to_liquidate, b.to_pay_amount::text as to_pay,
       b.contract_balance::text as contract_balance
     from contracts.contracts c
     join contracts.suppliers s on s.id = c.supplier_id
     join contracts.contract_financial_balances b on b.contract_id = c.id
     where ${f.where}
     order by c.number`,
    f.params,
  );
  return {
    title: 'Composição dos saldos',
    columns: [
      col('Contrato'),
      col('Fornecedor'),
      col('Valor atualizado', 'money'),
      col('Empenhado', 'money'),
      col('Atestado', 'money'),
      col('Glosado', 'money'),
      col('Liquidado', 'money'),
      col('Retido', 'money'),
      col('Pago', 'money'),
      col('A liquidar', 'money'),
      col('A pagar', 'money'),
      col('Saldo contratual', 'money'),
    ],
    rows: rows.map((x) =>
      cells([
        x.number!,
        x.supplier!,
        x.current_value!,
        x.committed!,
        x.attested!,
        x.glosa!,
        x.liquidated!,
        x.withheld!,
        x.paid!,
        x.to_liquidate!,
        x.to_pay!,
        x.contract_balance!,
      ]),
    ),
    empty: 'Nenhum contrato no filtro.',
    note: 'Saldo contratual = valor atualizado − (atestado − glosas efetivadas). A pagar = liquidado − deduções − pago.',
  };
}

async function commitmentSections(
  q: ReportQuery,
  r: FinanceReportRequest,
): Promise<ReportSection[]> {
  const f = contractFilter(r);
  const params = [...f.params];
  const where = `${f.where}${year('e.year', r, params)}${period('e.issued_on', r, params)}`;
  const rows = await q<Record<string, string | number | null>>(
    `select e.number || '/' || e.year as number, e.issued_on::text as issued_on, c.number as contract,
       s.name as supplier, e.kind, e.funding_source, e.expense_nature,
       b.initial_amount::text as initial, b.reinforcements::text as reinforcements,
       b.annulments::text as annulments, b.committed_amount::text as committed,
       b.liquidated_amount::text as liquidated, b.paid_amount::text as paid,
       b.available_amount::text as available, e.rp_status
     from contracts.commitments e
     join contracts.commitment_balances b on b.commitment_id = e.id
     join contracts.contracts c on c.id = e.contract_id
     join contracts.suppliers s on s.id = c.supplier_id
     where ${where}
     order by e.year, e.issued_on, e.number`,
    params,
  );
  const moves = await q<Record<string, string | null>>(
    `select e.number || '/' || e.year as commitment, m.moved_on::text as moved_on, m.kind,
       m.document_number, m.amount::text as amount, m.justification
     from contracts.commitment_movements m
     join contracts.commitments e on e.id = m.commitment_id
     join contracts.contracts c on c.id = e.contract_id
     where ${where}
     order by e.year, e.number, m.moved_on, m.created_at`,
    params,
  );
  return [
    {
      title: 'Empenhos',
      columns: [
        col('Empenho'),
        col('Emissão', 'date'),
        col('Contrato'),
        col('Fornecedor'),
        col('Espécie'),
        col('Fonte'),
        col('Natureza'),
        col('Inicial', 'money'),
        col('Reforços', 'money'),
        col('Anulações', 'money'),
        col('Empenhado', 'money'),
        col('Liquidado', 'money'),
        col('Pago', 'money'),
        col('Saldo', 'money'),
        col('Restos a pagar'),
      ],
      rows: rows.map((x) =>
        cells([
          x.number as string,
          x.issued_on as string,
          x.contract as string,
          x.supplier as string,
          label(x.kind as string),
          x.funding_source as string | null,
          x.expense_nature as string | null,
          x.initial as string,
          x.reinforcements as string,
          x.annulments as string,
          x.committed as string,
          x.liquidated as string,
          x.paid as string,
          x.available as string,
          label(x.rp_status as string),
        ]),
      ),
      empty: 'Nenhum empenho no filtro.',
    },
    {
      title: 'Movimentações',
      columns: [
        col('Empenho'),
        col('Data', 'date'),
        col('Movimento'),
        col('Documento'),
        col('Valor', 'money'),
        col('Justificativa'),
      ],
      rows: moves.map((m) =>
        cells([
          m.commitment!,
          m.moved_on!,
          label(m.kind ?? null),
          m.document_number ?? null,
          m.amount!,
          m.justification ?? null,
        ]),
      ),
      empty: 'Nenhuma movimentação.',
    },
  ];
}

async function invoiceSection(q: ReportQuery, r: FinanceReportRequest): Promise<ReportSection> {
  const f = contractFilter(r);
  const params = [...f.params];
  const where = `${f.where}${period('i.received_on', r, params)}${year('extract(year from i.received_on)::int', r, params)}`;
  const rows = await q<Record<string, string | number | null>>(
    `select i.number || case when i.series <> '' then '/' || i.series else '' end as number,
       c.number as contract, s.name as supplier, i.received_on::text as received_on,
       i.status, i.gross_amount::text as gross, i.attested_amount::text as attested,
       b.glosa_amount::text as glosa, b.liquidated_amount::text as liquidated,
       b.paid_amount::text as paid, b.financial_status,
       case when i.status in ('recebida', 'em_conferencia', 'aguardando_atesto', 'aguardando_correcao')
         then (current_date - i.received_on)::int end as days_pending,
       (select count(*)::int from contracts.invoice_reviews rv
         where rv.invoice_id = i.id and rv.kind in ('inconsistencia', 'correcao_solicitada')) as issues
     from contracts.invoices i
     join contracts.invoice_balances b on b.invoice_id = i.id
     join contracts.contracts c on c.id = i.contract_id
     join contracts.suppliers s on s.id = c.supplier_id
     where ${where}
     order by i.received_on, i.created_at`,
    params,
  );
  return {
    title: 'Notas fiscais',
    columns: [
      col('Nota'),
      col('Contrato'),
      col('Fornecedor'),
      col('Recebida', 'date'),
      col('Conferência'),
      col('Bruto', 'money'),
      col('Atestado', 'money'),
      col('Glosado', 'money'),
      col('Liquidado', 'money'),
      col('Pago', 'money'),
      col('Situação financeira'),
      col('Dias pendente', 'number'),
      col('Inconsistências', 'number'),
    ],
    rows: rows.map((x) =>
      cells([
        x.number as string,
        x.contract as string,
        x.supplier as string,
        x.received_on as string,
        label(x.status as string),
        x.gross as string,
        x.attested as string | null,
        x.glosa as string,
        x.liquidated as string,
        x.paid as string,
        label(x.financial_status as string),
        x.days_pending as number | null,
        x.issues as number,
      ]),
    ),
    empty: 'Nenhuma nota no filtro.',
  };
}

async function liquidationSections(
  q: ReportQuery,
  r: FinanceReportRequest,
): Promise<ReportSection[]> {
  const f = contractFilter(r);
  const params = [...f.params];
  const where = `${f.where}${period('l.liquidated_on', r, params)}${year('extract(year from l.liquidated_on)::int', r, params)}`;
  const rows = await q<Record<string, string | null>>(
    `select l.document_number, l.liquidated_on::text as liquidated_on, c.number as contract,
       i.number as invoice, e.number || '/' || e.year as commitment, l.status,
       b.gross_amount::text as gross, b.deductions_amount::text as deductions,
       b.withheld_amount::text as withheld, b.net_amount::text as net,
       b.paid_amount::text as paid, b.to_pay_amount::text as to_pay, l.status_reason
     from contracts.liquidations l
     join contracts.liquidation_balances b on b.liquidation_id = l.id
     join contracts.contracts c on c.id = l.contract_id
     join contracts.invoices i on i.id = l.invoice_id
     join contracts.commitments e on e.id = l.commitment_id
     where ${where}
     order by l.liquidated_on, l.created_at`,
    params,
  );
  const withholdings = await q<Record<string, string | null>>(
    `select l.document_number, t.name as type, w.base_amount::text as base, w.rate::text as rate,
       w.amount::text as amount, w.withheld_on::text as withheld_on,
       case when w.rate is not null and abs(round(w.base_amount * w.rate / 100, 2) - w.amount) > 0.05
         then 'Conferir: base × alíquota difere do valor' end as check_note
     from contracts.withholdings w
     join contracts.withholding_types t on t.id = w.withholding_type_id
     join contracts.liquidations l on l.id = w.liquidation_id
     join contracts.contracts c on c.id = l.contract_id
     where ${where} and l.status = 'registrada'
     order by l.liquidated_on, w.created_at`,
    params,
  );
  const gf = contractFilter(r);
  const gp = [...gf.params];
  const gwhere = `${gf.where}${period('g.created_at::date', r, gp)}${year('g.year', r, gp)}`;
  const glosas = await q<Record<string, string | number | null>>(
    `select g.number || '/' || g.year as number, c.number as contract, g.status,
       g.amount::text as amount, g.reversal_amount::text as reversal,
       g.effective_amount::text as effective, g.reason
     from contracts.glosas g
     join contracts.contracts c on c.id = g.contract_id
     where ${gwhere}
     order by g.year, g.number`,
    gp,
  );
  return [
    {
      title: 'Liquidações',
      columns: [
        col('Documento'),
        col('Data', 'date'),
        col('Contrato'),
        col('Nota'),
        col('Empenho'),
        col('Situação'),
        col('Bruto', 'money'),
        col('Deduções', 'money'),
        col('Retido', 'money'),
        col('Líquido', 'money'),
        col('Pago', 'money'),
        col('A pagar', 'money'),
        col('Motivo do estorno'),
      ],
      rows: rows.map((x) =>
        cells([
          x.document_number!,
          x.liquidated_on!,
          x.contract!,
          x.invoice!,
          x.commitment!,
          label(x.status),
          x.gross!,
          x.deductions!,
          x.withheld!,
          x.net!,
          x.paid!,
          x.to_pay!,
          x.status_reason,
        ]),
      ),
      empty: 'Nenhuma liquidação no filtro.',
    },
    {
      title: 'Retenções',
      columns: [
        col('Liquidação'),
        col('Tipo'),
        col('Base', 'money'),
        col('Alíquota (%)', 'number'),
        col('Valor', 'money'),
        col('Data', 'date'),
        col('Conferência'),
      ],
      rows: withholdings.map((w) =>
        cells([
          w.document_number!,
          w.type!,
          w.base!,
          w.rate ?? null,
          w.amount!,
          w.withheld_on!,
          w.check_note ?? null,
        ]),
      ),
      empty: 'Nenhuma retenção.',
    },
    {
      title: 'Glosas',
      columns: [
        col('Glosa'),
        col('Contrato'),
        col('Situação'),
        col('Valor', 'money'),
        col('Revertido', 'money'),
        col('Efetivo', 'money'),
        col('Motivo'),
      ],
      rows: glosas.map((g) =>
        cells([
          g.number as string,
          g.contract as string,
          label(g.status as string),
          g.amount as string,
          g.reversal as string | null,
          g.effective as string,
          g.reason as string,
        ]),
      ),
      empty: 'Nenhuma glosa.',
    },
  ];
}

async function paymentSections(q: ReportQuery, r: FinanceReportRequest): Promise<ReportSection[]> {
  const f = contractFilter(r);
  const params = [...f.params];
  const where = `${f.where}${period('p.paid_on', r, params)}${year('extract(year from p.paid_on)::int', r, params)}`;
  const rows = await q<Record<string, string | null>>(
    `select p.document_number, p.paid_on::text as paid_on, c.number as contract,
       l.document_number as liquidation, p.status, p.net_amount::text as net,
       p.withheld_amount::text as withheld, p.gross_amount::text as gross, p.funding_source,
       p.out_of_order_reason, p.status_reason
     from contracts.payments p
     join contracts.liquidations l on l.id = p.liquidation_id
     join contracts.contracts c on c.id = p.contract_id
     where ${where}
     order by p.paid_on, p.created_at`,
    params,
  );
  const qf = contractFilter(r);
  const queue = await q<Record<string, string | number | null>>(
    `select x.organization, x.funding_source, x.position, x.document_number, x.liquidated_on,
       c.number as contract, s.name as supplier, x.to_pay
     from (
       select o.name as organization, coalesce(e.funding_source, '—') as funding_source,
         row_number() over (partition by k.organization_id, coalesce(e.funding_source, '')
                            order by l.liquidated_on, l.created_at, l.id)::int as position,
         l.document_number, l.liquidated_on::text as liquidated_on, l.contract_id,
         b.to_pay_amount::text as to_pay
       from contracts.liquidations l
       join contracts.liquidation_balances b on b.liquidation_id = l.id
       join contracts.commitments e on e.id = l.commitment_id
       join contracts.contracts k on k.id = l.contract_id
       join core.organizations o on o.id = k.organization_id
       where l.status = 'registrada' and b.to_pay_amount > 0 and k.deleted_at is null
     ) x
     join contracts.contracts c on c.id = x.contract_id
     join contracts.suppliers s on s.id = c.supplier_id
     where ${qf.where}
     order by x.organization, x.funding_source, x.position`,
    qf.params,
  );
  return [
    {
      title: 'Pagamentos registrados',
      columns: [
        col('Ordem bancária'),
        col('Data', 'date'),
        col('Contrato'),
        col('Liquidação'),
        col('Situação'),
        col('Líquido', 'money'),
        col('Retenções', 'money'),
        col('Bruto', 'money'),
        col('Fonte'),
        col('Fora da ordem: justificativa'),
        col('Motivo do estorno'),
      ],
      rows: rows.map((x) =>
        cells([
          x.document_number!,
          x.paid_on!,
          x.contract!,
          x.liquidation!,
          label(x.status),
          x.net!,
          x.withheld!,
          x.gross!,
          x.funding_source,
          x.out_of_order_reason,
          x.status_reason,
        ]),
      ),
      empty: 'Nenhum pagamento no filtro.',
    },
    {
      title: 'Pendentes, na ordem cronológica (art. 141 da Lei 14.133/2021)',
      columns: [
        col('Entidade'),
        col('Fonte'),
        col('Posição', 'number'),
        col('Liquidação'),
        col('Data', 'date'),
        col('Contrato'),
        col('Fornecedor'),
        col('A pagar', 'money'),
      ],
      rows: queue.map((x) =>
        cells([
          x.organization as string,
          x.funding_source as string,
          x.position as number,
          x.document_number as string,
          x.liquidated_on as string,
          x.contract as string,
          x.supplier as string,
          x.to_pay as string,
        ]),
      ),
      empty: 'Nenhuma liquidação aguardando pagamento.',
      note: 'A posição considera todas as liquidações da entidade e da fonte, inclusive de contratos fora do seu alcance.',
    },
  ];
}

async function executionSections(
  q: ReportQuery,
  r: FinanceReportRequest,
): Promise<ReportSection[]> {
  const groups: [string, string, string][] = [
    ['Por entidade', 'Entidade', 'o.name'],
    ['Por secretaria ou unidade gestora', 'Unidade', "coalesce(u.name, '—')"],
    ['Por fornecedor', 'Fornecedor', 's.name'],
  ];
  const out: ReportSection[] = [];
  for (const [title, head, expr] of groups) {
    const f = contractFilter(r);
    const params = [...f.params];
    const yr = year('e.year', r, params);
    const rows = await q<Record<string, string | number>>(
      `select ${expr} as grp, e.year,
         sum(b.committed_amount)::numeric(18, 2)::text as committed,
         sum(b.liquidated_amount)::numeric(18, 2)::text as liquidated,
         sum(b.paid_amount)::numeric(18, 2)::text as paid,
         sum(b.available_amount)::numeric(18, 2)::text as available,
         count(distinct c.id)::int as contracts
       from contracts.commitments e
       join contracts.commitment_balances b on b.commitment_id = e.id
       join contracts.contracts c on c.id = e.contract_id
       join contracts.suppliers s on s.id = c.supplier_id
       join core.organizations o on o.id = c.organization_id
       left join core.organizational_units u on u.id = c.managing_unit_id
       where ${f.where}${yr}
       group by 1, 2
       order by 1, 2`,
      params,
    );
    out.push({
      title,
      columns: [
        col(head),
        col('Exercício', 'number'),
        col('Contratos', 'number'),
        col('Empenhado', 'money'),
        col('Liquidado', 'money'),
        col('Pago', 'money'),
        col('Saldo de empenho', 'money'),
      ],
      rows: rows.map((x) =>
        cells([
          x.grp as string,
          x.year as number,
          x.contracts as number,
          x.committed as string,
          x.liquidated as string,
          x.paid as string,
          x.available as string,
        ]),
      ),
      empty: 'Nenhum empenho no filtro.',
    });
  }
  return out;
}

async function yearsSection(q: ReportQuery, contractId: string): Promise<ReportSection> {
  const rows = await q<Record<string, string | number>>(
    `select e.year, count(*)::int as n, sum(b.committed_amount)::numeric(18, 2)::text as committed,
       sum(b.liquidated_amount)::numeric(18, 2)::text as liquidated,
       sum(b.paid_amount)::numeric(18, 2)::text as paid,
       sum(b.available_amount)::numeric(18, 2)::text as available
     from contracts.commitments e
     join contracts.commitment_balances b on b.commitment_id = e.id
     where e.contract_id = $1
     group by e.year order by e.year`,
    [contractId],
  );
  return {
    title: 'Por exercício',
    columns: [
      col('Exercício', 'number'),
      col('Empenhos', 'number'),
      col('Empenhado', 'money'),
      col('Liquidado', 'money'),
      col('Pago', 'money'),
      col('Saldo de empenho', 'money'),
    ],
    rows: rows.map((x) =>
      cells([
        x.year as number,
        x.n as number,
        x.committed as string,
        x.liquidated as string,
        x.paid as string,
        x.available as string,
      ]),
    ),
    empty: 'Nenhum empenho registrado.',
  };
}

/** Monta os dados do relatório pedido. */
export async function buildFinanceReport(
  q: ReportQuery,
  r: FinanceReportRequest,
): Promise<FinanceReportData> {
  const facts: [string, string][] = [];
  let organizationId = r.organizationId ?? null;
  if (r.contractId) {
    const c = (
      await q<{
        number: string;
        supplier: string;
        organization_id: string;
        last_entry: string | null;
      }>(
        `select c.number, s.name as supplier, c.organization_id,
           (select max(v.effective_on)::text from contracts.contract_value_entries v
             where v.contract_id = c.id) as last_entry
         from contracts.contracts c join contracts.suppliers s on s.id = c.supplier_id
         where c.id = $1`,
        [r.contractId],
      )
    )[0];
    if (c) {
      facts.push(['Contrato', `${c.number} · ${c.supplier}`]);
      if (c.last_entry) {
        facts.push([
          'Última entrada no livro de valores',
          c.last_entry.split('-').reverse().join('/'),
        ]);
      }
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
  if (r.year) facts.push(['Exercício', String(r.year)]);
  if (r.periodStart || r.periodEnd) {
    const fmt = (d?: string | null) => (d ? d.split('-').reverse().join('/') : '…');
    facts.push(['Período', `${fmt(r.periodStart)} a ${fmt(r.periodEnd)}`]);
  }
  if (r.contractIds) facts.push(['Alcance', 'Somente contratos visíveis a quem pediu']);

  let sections: ReportSection[];
  switch (r.kind) {
    case 'financeiro_contrato':
      sections = [
        await balanceSection(q, r),
        ...(r.contractId ? [await yearsSection(q, r.contractId)] : []),
        ...(await commitmentSections(q, r)),
        await invoiceSection(q, r),
        ...(await liquidationSections(q, r)),
        ...(await paymentSections(q, r)),
      ];
      break;
    case 'financeiro_empenhos':
      sections = await commitmentSections(q, r);
      break;
    case 'financeiro_notas':
      sections = [await invoiceSection(q, r)];
      break;
    case 'financeiro_liquidacoes':
      sections = await liquidationSections(q, r);
      break;
    case 'financeiro_pagamentos':
      sections = await paymentSections(q, r);
      break;
    case 'financeiro_execucao':
      sections = [await balanceSection(q, r), ...(await executionSections(q, r))];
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
