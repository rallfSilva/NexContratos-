import type { FinanceReportData, ReportColumn, ReportQuery, ReportSection } from './finance.js';

/**
 * Relatórios das alterações contratuais e preenchimento dos modelos de documento (fase 07,
 * entrega 6b). Mesma montagem para o PDF (worker) e a planilha XLSX (API); valores em texto
 * decimal. Roda dentro da transação do órgão (RLS forçada).
 */

export const CHANGE_REPORT_KINDS = {
  alteracoes_contrato: 'Histórico de alterações do contrato',
  alteracoes_consolidado: 'Alterações contratuais consolidadas',
} as const;
export type ChangeReportKind = keyof typeof CHANGE_REPORT_KINDS;

export interface ChangeReportRequest {
  kind: ChangeReportKind;
  contractId?: string | null;
  organizationId?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  /** Contratos visíveis a quem pediu; `null` quando vê todos os do órgão. */
  contractIds?: string[] | null;
}

export const CHANGE_REPORT_NOTICE =
  'Registros do acompanhamento das alterações no NexContratos, calculados pelos livros de ' +
  'vigência, itens e valores. Os instrumentos assinados e publicados são os documentos oficiais.';

const col = (label: string, kind: ReportColumn['kind'] = 'text'): ReportColumn => ({ label, kind });
const cells = (row: (string | number | null | undefined)[]) => row.map((v) => v ?? null);

const LABEL: Record<string, string> = {
  aditivo: 'Termo aditivo',
  apostilamento: 'Apostilamento',
  reajuste: 'Reajuste',
  repactuacao: 'Repactuação',
  reequilibrio: 'Reequilíbrio',
  registro: 'Registro',
  solicitada: 'Solicitada',
  em_instrucao: 'Em instrução',
  aguardando_documentos: 'Aguardando documentos',
  aguardando_decisao: 'Aguardando decisão',
  deferida: 'Deferida',
  deferida_parcialmente: 'Deferida parcialmente',
  indeferida: 'Indeferida',
  em_formalizacao: 'Em formalização',
  formalizada: 'Formalizada',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada',
  rascunho: 'Em preparação',
  formalizado: 'Formalizado',
  cancelado: 'Cancelado',
  original: 'Original',
  prorrogacao: 'Prorrogação',
  prorrogacao_automatica: 'Prorrogação automática (art. 111)',
  reducao: 'Redução',
  correcao: 'Correção',
  acrescimo: 'Acréscimo',
  supressao: 'Supressão',
  revisao: 'Revisão (reequilíbrio)',
  estorno: 'Estorno',
  outro: 'Outro',
};
const L = (v: string | null | undefined) => (v ? (LABEL[v] ?? v) : null);

export const instrumentTitle = (kind: string, number: number) =>
  kind === 'termo_aditivo'
    ? `${number}º Termo Aditivo`
    : kind === 'apostila'
      ? `${number}ª Apostila`
      : `Registro ${number}`;

export async function buildChangeReport(
  run: ReportQuery,
  req: ChangeReportRequest,
): Promise<FinanceReportData> {
  return req.kind === 'alteracoes_contrato'
    ? contractReport(run, req)
    : consolidatedReport(run, req);
}

async function contractReport(
  run: ReportQuery,
  req: ChangeReportRequest,
): Promise<FinanceReportData> {
  const id = req.contractId!;
  const [c] = await run<{
    number: string;
    supplier: string;
    organization_id: string;
    original_value: string;
    current_value: string;
    initial_updated_value: string;
    additions_pct: string | null;
    suppressions_pct: string | null;
    limit: string | null;
    original_ends_on: string;
    current_ends_on: string;
    starts_on: string;
  }>(
    `select c.number, s.name as supplier, c.organization_id, v.original_value::text,
       v.current_value::text, v.initial_updated_value::text, l.additions_pct::text,
       l.suppressions_pct::text, l.standard_additions_limit::text as limit,
       t.original_ends_on::text, t.current_ends_on::text, t.original_starts_on::text as starts_on
     from contracts.contracts c
     join contracts.suppliers s on s.id = c.supplier_id
     left join contracts.contract_values v on v.contract_id = c.id
     left join contracts.contract_change_limits l on l.contract_id = c.id
     left join contracts.contract_terms t on t.contract_id = c.id
     where c.id = $1`,
    [id],
  );
  const changes = await run<Record<string, string | null>>(
    `select ch.number || '/' || ch.year as code, ty.name as type, ch.track, ch.status,
       ch.requested_on::text, ch.decided_at::date::text as decided_on,
       ch.requested_amount::text, ch.approved_amount::text
     from contracts.contract_changes ch
     join contracts.contract_change_types ty on ty.id = ch.change_type_id
     where ch.contract_id = $1 order by ch.requested_on, ch.number`,
    [id],
  );
  const instruments = await run<Record<string, string | number | null>>(
    `select i.kind, i.number, i.status, i.signed_on::text, i.published_on::text,
       i.effects_start_on::text, i.summary
     from contracts.contract_instruments i where i.contract_id = $1
     order by i.created_at`,
    [id],
  );
  const terms = await run<Record<string, string | number | null>>(
    `select te.kind, te.ends_on::text, te.effective_on::text, i.kind as instrument_kind,
       i.number as instrument_number, te.reason
     from contracts.contract_term_entries te
     left join contracts.contract_instruments i on i.id = te.instrument_id
     where te.contract_id = $1 order by te.created_at`,
    [id],
  );
  const values = await run<Record<string, string | null>>(
    `select e.kind, e.amount::text, e.effective_on::text, e.description
     from contracts.contract_value_entries e where e.contract_id = $1
     order by e.effective_on, e.created_at`,
    [id],
  );
  const pct = (v: string | null) =>
    v === null ? '—' : `${Number(v).toFixed(2).replace('.', ',')}%`;
  const sections: ReportSection[] = [
    {
      title: 'Procedimentos de alteração',
      columns: [
        col('Nº'),
        col('Tipo'),
        col('Trilha'),
        col('Situação'),
        col('Pedido em', 'date'),
        col('Decidido em', 'date'),
        col('Solicitado', 'money'),
        col('Aprovado', 'money'),
      ],
      rows: changes.map((r) =>
        cells([
          r.code,
          r.type,
          L(r.track),
          L(r.status),
          r.requested_on,
          r.decided_on,
          r.requested_amount,
          r.approved_amount,
        ]),
      ),
      empty: 'Nenhum pedido de alteração.',
    },
    {
      title: 'Instrumentos',
      columns: [
        col('Instrumento'),
        col('Situação'),
        col('Assinatura', 'date'),
        col('Publicação', 'date'),
        col('Efeitos', 'date'),
        col('Resumo'),
      ],
      rows: instruments.map((r) =>
        cells([
          instrumentTitle(String(r.kind), Number(r.number)),
          L(String(r.status)),
          r.signed_on as string | null,
          r.published_on as string | null,
          r.effects_start_on as string | null,
          r.summary as string | null,
        ]),
      ),
      empty: 'Nenhum instrumento.',
    },
    {
      title: 'Livro de vigência',
      columns: [
        col('Lançamento'),
        col('Fim', 'date'),
        col('Efeitos', 'date'),
        col('Instrumento'),
        col('Motivo'),
      ],
      rows: terms.map((r) =>
        cells([
          L(String(r.kind)),
          r.ends_on as string,
          r.effective_on as string,
          r.instrument_kind
            ? instrumentTitle(String(r.instrument_kind), Number(r.instrument_number))
            : null,
          r.reason as string | null,
        ]),
      ),
      empty: 'Nenhum lançamento de vigência.',
    },
    {
      title: 'Livro de valores',
      columns: [col('Lançamento'), col('Valor', 'money'), col('Efeitos', 'date'), col('Descrição')],
      rows: values.map((r) => cells([L(r.kind), r.amount, r.effective_on, r.description])),
      empty: 'Nenhum lançamento de valor.',
    },
  ];
  return {
    organizationId: c?.organization_id ?? null,
    facts: c
      ? [
          ['Contrato', c.number],
          ['Contratada', c.supplier],
          ['Valor inicial', c.original_value],
          ['Valor inicial atualizado', c.initial_updated_value],
          ['Valor atual', c.current_value],
          [
            'Acréscimos sobre o inicial atualizado',
            `${pct(c.additions_pct)} (limite ${pct(c.limit)})`,
          ],
          ['Supressões sobre o inicial atualizado', pct(c.suppressions_pct)],
          ['Vigência original', `${c.starts_on} a ${c.original_ends_on}`],
          ['Fim da vigência atual', c.current_ends_on],
        ]
      : [],
    sections,
  };
}

async function consolidatedReport(
  run: ReportQuery,
  req: ChangeReportRequest,
): Promise<FinanceReportData> {
  const params = [
    req.periodStart ?? null,
    req.periodEnd ?? null,
    req.organizationId ?? null,
    req.contractIds ?? null,
  ];
  const scope = `c.deleted_at is null
    and ($3::uuid is null or c.organization_id = $3::uuid)
    and ($4::uuid[] is null or c.id = any($4::uuid[]))`;
  const changes = await run<Record<string, string | null>>(
    `select c.number as contract, ch.number || '/' || ch.year as code, ty.name as type, ch.track,
       ch.status, ch.requested_on::text, ch.decided_at::date::text as decided_on,
       ch.requested_amount::text, ch.approved_amount::text
     from contracts.contract_changes ch
     join contracts.contracts c on c.id = ch.contract_id
     join contracts.contract_change_types ty on ty.id = ch.change_type_id
     where ${scope}
       and ($1::date is null or ch.requested_on >= $1::date)
       and ($2::date is null or ch.requested_on <= $2::date)
     order by c.number, ch.requested_on`,
    params,
  );
  const totals = await run<{ track: string; total: number; approved: string; open: number }>(
    `select ch.track, count(*)::int as total,
       coalesce(sum(ch.approved_amount) filter (where ch.status in ('formalizada', 'encerrada')), 0)::numeric(18, 2)::text as approved,
       count(*) filter (where ch.status in ('solicitada', 'em_instrucao', 'aguardando_documentos', 'aguardando_decisao'))::int as open
     from contracts.contract_changes ch
     join contracts.contracts c on c.id = ch.contract_id
     where ${scope}
       and ($1::date is null or ch.requested_on >= $1::date)
       and ($2::date is null or ch.requested_on <= $2::date)
     group by ch.track order by ch.track`,
    params,
  );
  const instruments = await run<Record<string, string | number | null>>(
    `select c.number as contract, i.kind, i.number, i.signed_on::text, i.published_on::text,
       i.effects_start_on::text
     from contracts.contract_instruments i
     join contracts.contracts c on c.id = i.contract_id
     where ${scope} and i.status = 'formalizado'
       and ($1::date is null or i.signed_on >= $1::date)
       and ($2::date is null or i.signed_on <= $2::date)
     order by i.signed_on, c.number`,
    params,
  );
  const unpublished = instruments.filter((i) => i.kind !== 'registro' && !i.published_on).length;
  return {
    organizationId: req.organizationId ?? null,
    facts: [
      ['Período', `${req.periodStart ?? 'início'} a ${req.periodEnd ?? 'hoje'}`],
      ['Pedidos no período', String(changes.length)],
      ['Instrumentos formalizados', String(instruments.length)],
      ['Instrumentos sem publicação registrada', String(unpublished)],
    ],
    sections: [
      {
        title: 'Resumo por trilha',
        columns: [
          col('Trilha'),
          col('Pedidos', 'number'),
          col('Em aberto', 'number'),
          col('Aprovado e formalizado', 'money'),
        ],
        rows: totals.map((t) => cells([L(t.track), t.total, t.open, t.approved])),
        empty: 'Nenhum pedido no período.',
      },
      {
        title: 'Pedidos de alteração',
        columns: [
          col('Contrato'),
          col('Nº'),
          col('Tipo'),
          col('Situação'),
          col('Pedido em', 'date'),
          col('Decidido em', 'date'),
          col('Solicitado', 'money'),
          col('Aprovado', 'money'),
        ],
        rows: changes.map((r) =>
          cells([
            r.contract,
            r.code,
            r.type,
            L(r.status),
            r.requested_on,
            r.decided_on,
            r.requested_amount,
            r.approved_amount,
          ]),
        ),
        empty: 'Nenhum pedido no período.',
      },
      {
        title: 'Instrumentos formalizados',
        columns: [
          col('Contrato'),
          col('Instrumento'),
          col('Assinatura', 'date'),
          col('Publicação', 'date'),
          col('Efeitos', 'date'),
        ],
        rows: instruments.map((r) =>
          cells([
            r.contract as string,
            instrumentTitle(String(r.kind), Number(r.number)),
            r.signed_on as string | null,
            r.published_on as string | null,
            r.effects_start_on as string | null,
          ]),
        ),
        empty: 'Nenhum instrumento formalizado no período.',
        note: 'A divulgação no PNCP é condição de eficácia (Lei 14.133/2021, art. 94).',
      },
    ],
  };
}

// ------------------------------------------------------------------------------------------
// Modelos de documento

export const TEMPLATE_FIELDS: Record<string, string> = {
  'orgao.nome': 'Razão social da entidade contratante',
  'orgao.cnpj': 'CNPJ da entidade contratante',
  'orgao.cidade': 'Cidade e UF da entidade',
  'contrato.numero': 'Número do contrato',
  'contrato.processo': 'Número do processo',
  'contrato.objeto': 'Objeto do contrato',
  'contrato.valor_inicial': 'Valor inicial',
  'contrato.valor_atual': 'Valor atual (pelos livros)',
  'contrato.vigencia': 'Início e fim vigentes',
  'contratada.nome': 'Razão social da contratada',
  'contratada.documento': 'CNPJ ou CPF da contratada',
  'pedido.numero': 'Número do pedido de alteração',
  'pedido.tipo': 'Tipo do pedido',
  'pedido.descricao': 'Descrição do pedido',
  'instrumento.titulo': 'Título do instrumento (ex.: 2º Termo Aditivo)',
  'instrumento.resumo': 'Resumo do instrumento',
  'instrumento.efeitos': 'Início dos efeitos',
  'alteracoes.lista': 'Lista das alterações (gerada)',
  'alteracoes.justificativa': 'Justificativas dos pedidos',
  'alteracoes.fundamento': 'Fundamento legal dos pedidos',
  'alteracoes.impacto': 'Impacto financeiro aprovado (ou solicitado)',
  'data.hoje': 'Data de hoje, por extenso',
};

/** Campos cujo valor já é HTML gerado pelo sistema (o resto é texto, sempre escapado). */
const HTML_FIELDS = new Set(['alteracoes.lista']);

export const escapeHtml = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!,
  );

/** Troca cada `{{campo}}` pelo valor; campo desconhecido fica visível, marcado para revisão. */
export function fillTemplate(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/g, (_, key: string) => {
    if (!(key in values)) return `<mark>[campo desconhecido: ${escapeHtml(key)}]</mark>`;
    const v = values[key]!;
    if (v === '') return '<mark>[a preencher]</mark>';
    return HTML_FIELDS.has(key) ? v : escapeHtml(v);
  });
}

/** Rejeita o que não cabe num modelo (scripts, eventos, quadros e endereços javascript:). */
export function unsafeTemplateReason(body: string): string | null {
  if (/<\s*(script|iframe|object|embed|link|meta|base|form)\b/i.test(body)) {
    return 'o modelo não pode ter scripts, quadros, formulários ou recursos externos';
  }
  if (/\son[a-z]+\s*=/i.test(body)) return 'o modelo não pode ter atributos de evento (on...)';
  if (/javascript:|vbscript:|data:text\/html/i.test(body))
    return 'o modelo não pode ter endereços executáveis';
  if (/(src|href)\s*=\s*["']?\s*(https?:)?\/\//i.test(body)) {
    return 'o modelo não pode carregar imagens ou links externos';
  }
  return null;
}

const brl = (v: string | null) => {
  if (v === null) return '';
  const negative = v.startsWith('-');
  const [int = '0', frac = ''] = v.replace('-', '').split('.');
  return `${negative ? '-' : ''}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${(frac + '00').slice(0, 2)}`;
};
const brDate = (d: string | null) => (d ? d.split('-').reverse().join('/') : '');
const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];
export const longDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${Number(d)} de ${MONTHS[Number(m) - 1]} de ${y}`;
};

const NATURE: Record<string, string> = {
  quantitativa: 'Alteração quantitativa',
  qualitativa: 'Alteração qualitativa',
  prazo: 'Prorrogação ou alteração de prazo',
  preco: 'Alteração de preço',
  valor: 'Alteração de valor',
  clausula: 'Alteração de cláusula',
  cadastral: 'Alteração cadastral',
};

/**
 * Valores dos campos para um instrumento (todas as alterações ligadas a ele) ou para um pedido.
 * `today` vem no fuso do órgão.
 */
export async function templateValues(
  run: ReportQuery,
  target: { instrumentId?: string | null; changeId?: string | null },
  today: string,
): Promise<{ values: Record<string, string>; contractId: string; organizationId: string }> {
  const [inst] = target.instrumentId
    ? await run<{
        contract_id: string;
        kind: string;
        number: number;
        summary: string | null;
        effects: string | null;
      }>(
        `select contract_id, kind, number, summary, effects_start_on::text as effects
         from contracts.contract_instruments where id = $1`,
        [target.instrumentId],
      )
    : [];
  const changes = await run<{
    id: string;
    contract_id: string;
    code: string;
    type: string;
    description: string;
    justification: string;
    legal_basis: string | null;
    requested: string | null;
    approved: string | null;
  }>(
    `select ch.id, ch.contract_id, ch.number || '/' || ch.year as code, ty.name as type,
       ch.description, ch.justification, coalesce(ch.legal_basis, ty.legal_basis_hint) as legal_basis,
       ch.requested_amount::text as requested, ch.approved_amount::text as approved
     from contracts.contract_changes ch
     join contracts.contract_change_types ty on ty.id = ch.change_type_id
     where ${target.instrumentId ? 'ch.instrument_id = $1' : 'ch.id = $1'}
     order by ch.number`,
    [target.instrumentId ?? target.changeId],
  );
  const contractId = inst?.contract_id ?? changes[0]?.contract_id;
  if (!contractId) throw new Error('alvo do modelo não encontrado');
  const [c] = await run<{
    number: string;
    process_number: string | null;
    object: string;
    organization_id: string;
    legal_name: string;
    cnpj: string | null;
    city: string | null;
    uf: string | null;
    supplier: string;
    document: string;
    original_value: string | null;
    current_value: string | null;
    starts_on: string | null;
    ends_on: string;
  }>(
    `select c.number, c.process_number, c.object, c.organization_id, o.legal_name, o.cnpj, o.city,
       o.uf, s.name as supplier, s.document, v.original_value::text, v.current_value::text,
       c.starts_on::text, c.ends_on::text
     from contracts.contracts c
     join core.organizations o on o.id = c.organization_id
     join contracts.suppliers s on s.id = c.supplier_id
     left join contracts.contract_values v on v.contract_id = c.id
     where c.id = $1`,
    [contractId],
  );
  const lines = changes.length
    ? await run<{
        nature: string;
        direction: string | null;
        description: string | null;
        item: string | null;
        quantity_delta: string | null;
        unit_price_after: string | null;
        term_ends_after: string | null;
        requested: string | null;
        approved: string | null;
        estimate: string | null;
      }>(
        `select l.nature, l.direction, l.description, ci.description as item,
           case when l.nature in ('quantitativa', 'qualitativa') and ci.id is not null
             then round(coalesce(l.approved_quantity_delta, l.quantity_delta)
               * contracts.item_price_on(ci.tenant_id, ci.id, current_date), 2)::text end as estimate,
           coalesce(l.approved_quantity_delta, l.quantity_delta)::text as quantity_delta,
           coalesce(l.approved_unit_price, l.unit_price_after)::text as unit_price_after,
           coalesce(l.approved_term_ends, l.term_ends_after)::text as term_ends_after,
           l.requested_amount::text as requested, l.approved_amount::text as approved
         from contracts.contract_change_lines l
         left join contracts.contract_items ci on ci.id = l.contract_item_id
         where l.change_id = any($1::uuid[]) order by l.change_id, l.position`,
        [changes.map((ch) => ch.id)],
      )
    : [];
  /** Valor da linha com sinal: aprovado, solicitado ou estimado pelo preço vigente do item. */
  const lineAmount = (l: (typeof lines)[number]): string | null => {
    const v = l.approved ?? l.requested ?? l.estimate;
    if (v === null) return null;
    const abs = v.replace('-', '');
    return l.direction === 'supressao' || v.startsWith('-') ? `-${abs}` : abs;
  };
  const lineText = (l: (typeof lines)[number]) => {
    const parts = [NATURE[l.nature] ?? l.nature];
    if (l.direction) parts.push(l.direction === 'acrescimo' ? '(acréscimo)' : '(supressão)');
    if (l.item) parts.push(`– item ${l.item}`);
    if (l.quantity_delta) parts.push(`– quantidade ${l.quantity_delta.replace('.', ',')}`);
    if (l.unit_price_after && l.nature === 'preco')
      parts.push(`– novo preço unitário ${brl(l.unit_price_after)}`);
    if (l.term_ends_after) parts.push(`– vigência até ${brDate(l.term_ends_after)}`);
    const amount = lineAmount(l);
    if (amount) parts.push(`– ${brl(amount)}`);
    if (l.description) parts.push(`– ${l.description}`);
    return parts.join(' ');
  };
  const fromLines = lines.map(lineAmount).filter((v): v is string => v !== null);
  const impact = fromLines.length
    ? fromLines.reduce((s, v) => s + Math.round(Number(v) * 100), 0)
    : changes.reduce((s, ch) => s + Math.round(Number(ch.approved ?? ch.requested ?? 0) * 100), 0);
  const first = changes[0];
  const values: Record<string, string> = {
    'orgao.nome': c!.legal_name,
    'orgao.cnpj': c!.cnpj ?? '',
    'orgao.cidade': [c!.city, c!.uf].filter(Boolean).join('/'),
    'contrato.numero': c!.number,
    'contrato.processo': c!.process_number ?? '',
    'contrato.objeto': c!.object,
    'contrato.valor_inicial': brl(c!.original_value),
    'contrato.valor_atual': brl(c!.current_value),
    'contrato.vigencia': `${brDate(c!.starts_on)} a ${brDate(c!.ends_on)}`,
    'contratada.nome': c!.supplier,
    'contratada.documento': c!.document,
    'pedido.numero': changes.map((ch) => ch.code).join(', '),
    'pedido.tipo': [...new Set(changes.map((ch) => ch.type))].join(', '),
    'pedido.descricao': changes.map((ch) => ch.description).join(' '),
    'instrumento.titulo': inst ? instrumentTitle(inst.kind, inst.number) : '',
    'instrumento.resumo': inst?.summary ?? first?.description ?? '',
    'instrumento.efeitos': brDate(inst?.effects ?? null),
    'alteracoes.lista': lines.length
      ? `<ol>${lines.map((l) => `<li>${escapeHtml(lineText(l))}</li>`).join('')}</ol>`
      : '',
    'alteracoes.justificativa': changes.map((ch) => ch.justification).join(' '),
    'alteracoes.fundamento': [...new Set(changes.map((ch) => ch.legal_basis).filter(Boolean))].join(
      '; ',
    ),
    'alteracoes.impacto': changes.length ? brl((impact / 100).toFixed(2)) : '',
    'data.hoje': longDate(today),
  };
  return { values, contractId, organizationId: c!.organization_id };
}
