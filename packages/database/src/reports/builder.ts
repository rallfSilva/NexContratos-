import type { ReportQuery, ReportSection } from './finance.js';
import type { ReportScope } from './scope.js';

/**
 * Construtor de relatórios (fase 10, §11.4). Conjuntos de dados **definidos no código**: cada
 * campo tem tipo, rótulo, expressão SQL fixa e a permissão exigida. A definição que vem da tela
 * só escolhe chaves (campos, filtros, agrupamento, ordenação, período) e valores; nenhum SQL,
 * nome de coluna ou expressão chega de fora. Os valores vão como parâmetros posicionais. A
 * consulta roda na transação do órgão (RLS) e respeita o alcance de quem lê (`ReportScope`).
 */

export type FieldType = 'text' | 'number' | 'money' | 'date' | 'enum' | 'boolean';

export interface BuilderField {
  key: string;
  label: string;
  type: FieldType;
  /** Expressão fixa sobre os aliases do conjunto. */
  expr: string;
  /** Permissão adicional para ver o campo (ex.: valores). */
  permission?: string;
  options?: Record<string, string>;
}

export interface BuilderDataset {
  code: string;
  title: string;
  module: string;
  permission: string;
  /** Alcance usado no filtro de visibilidade. */
  area: 'contracts' | 'documents' | 'instances' | 'none';
  from: string;
  /** Condição de alcance sobre os aliases (com os ids congelados). */
  scope: (scope: ReportScope, params: unknown[]) => string;
  fields: BuilderField[];
  /** Campo de data padrão do período. */
  periodField: string;
}

const p = (params: unknown[], v: unknown) => {
  params.push(v);
  return `$${params.length}`;
};
const ids = (col: string) => (list: string[] | null, params: unknown[]) =>
  list === null ? 'true' : `${col} = any(${p(params, `{${list.join(',')}}`)}::uuid[])`;

const CONTRACT_STATUS = {
  draft: 'Rascunho',
  active: 'Vigente',
  suspended: 'Suspenso',
  closed: 'Encerrado',
  terminated: 'Rescindido',
  cancelled: 'Cancelado',
};
const VALUE = 'contracts:contract:value_read';

const contractFields: BuilderField[] = [
  { key: 'contrato', label: 'Contrato', type: 'text', expr: 'c.number' },
  { key: 'objeto', label: 'Objeto', type: 'text', expr: 'c.object' },
  { key: 'fornecedor', label: 'Fornecedor', type: 'text', expr: 's.name' },
  { key: 'entidade', label: 'Entidade', type: 'text', expr: 'o.name' },
  { key: 'unidade', label: 'Unidade gestora', type: 'text', expr: 'u.name' },
];

export const BUILDER_DATASETS: BuilderDataset[] = [
  {
    code: 'contratos',
    title: 'Contratos',
    module: 'contracts.core',
    permission: 'contracts:contract:read',
    area: 'contracts',
    from: `contracts.contracts c
      join contracts.suppliers s on s.id = c.supplier_id
      join core.organizations o on o.id = c.organization_id
      left join core.organizational_units u on u.id = c.managing_unit_id
      left join contracts.contract_values v on v.contract_id = c.id`,
    scope: (sc, params) => `c.deleted_at is null and ${ids('c.id')(sc.contractIds, params)}`,
    periodField: 'inicio',
    fields: [
      ...contractFields,
      {
        key: 'situacao',
        label: 'Situação',
        type: 'enum',
        expr: 'c.status',
        options: CONTRACT_STATUS,
      },
      { key: 'modalidade', label: 'Modalidade', type: 'text', expr: 'c.bidding_modality' },
      { key: 'processo', label: 'Processo', type: 'text', expr: 'c.process_number' },
      { key: 'ano', label: 'Ano', type: 'number', expr: 'c.year' },
      { key: 'inicio', label: 'Início da vigência', type: 'date', expr: 'c.starts_on' },
      { key: 'fim', label: 'Fim da vigência', type: 'date', expr: 'c.ends_on' },
      {
        key: 'valor_global',
        label: 'Valor global',
        type: 'money',
        expr: 'c.global_value',
        permission: VALUE,
      },
      {
        key: 'valor_atual',
        label: 'Valor atual',
        type: 'money',
        expr: 'coalesce(v.current_value, c.global_value)',
        permission: VALUE,
      },
    ],
  },
  {
    code: 'itens',
    title: 'Itens dos contratos',
    module: 'contracts.core',
    permission: 'contracts:contract:read',
    area: 'contracts',
    from: `contracts.contract_items it
      join contracts.contracts c on c.id = it.contract_id
      join contracts.suppliers s on s.id = c.supplier_id
      join core.organizations o on o.id = c.organization_id
      left join core.organizational_units u on u.id = c.managing_unit_id`,
    scope: (sc, params) => `c.deleted_at is null and ${ids('c.id')(sc.contractIds, params)}`,
    periodField: 'inicio',
    fields: [
      ...contractFields,
      { key: 'inicio', label: 'Início da vigência', type: 'date', expr: 'c.starts_on' },
      { key: 'item', label: 'Item', type: 'number', expr: 'it.position' },
      { key: 'descricao', label: 'Descrição', type: 'text', expr: 'it.description' },
      { key: 'unidade_medida', label: 'Unidade de medida', type: 'text', expr: 'it.unit' },
      { key: 'quantidade', label: 'Quantidade', type: 'number', expr: 'it.quantity' },
      {
        key: 'preco',
        label: 'Preço unitário',
        type: 'money',
        expr: 'it.unit_price',
        permission: VALUE,
      },
      { key: 'total', label: 'Total do item', type: 'money', expr: 'it.total', permission: VALUE },
    ],
  },
  {
    code: 'fornecedores',
    title: 'Fornecedores',
    module: 'contracts.core',
    permission: 'contracts:supplier:read',
    area: 'none',
    from: `contracts.suppliers s`,
    scope: () => 's.deleted_at is null',
    periodField: 'cadastro',
    fields: [
      { key: 'nome', label: 'Razão social', type: 'text', expr: 's.name' },
      { key: 'fantasia', label: 'Nome fantasia', type: 'text', expr: 's.trade_name' },
      { key: 'documento', label: 'CNPJ/CPF', type: 'text', expr: 's.document' },
      {
        key: 'tipo',
        label: 'Tipo',
        type: 'enum',
        expr: 's.person_type',
        options: { pj: 'Pessoa jurídica', pf: 'Pessoa física' },
      },
      { key: 'cidade', label: 'Cidade', type: 'text', expr: 's.city' },
      { key: 'uf', label: 'UF', type: 'text', expr: 's.uf' },
      { key: 'situacao', label: 'Situação', type: 'text', expr: 's.status' },
      {
        key: 'cadastro',
        label: 'Cadastrado em',
        type: 'date',
        expr: `(s.created_at at time zone 'America/Sao_Paulo')::date`,
      },
    ],
  },
  {
    code: 'empenhos',
    title: 'Empenhos',
    module: 'contracts.finance',
    permission: 'contracts:finance:read',
    area: 'contracts',
    from: `contracts.commitments e
      join contracts.contracts c on c.id = e.contract_id
      join contracts.suppliers s on s.id = c.supplier_id
      join core.organizations o on o.id = c.organization_id
      left join core.organizational_units u on u.id = c.managing_unit_id
      left join contracts.commitment_balances b on b.commitment_id = e.id`,
    scope: (sc, params) => `c.deleted_at is null and ${ids('c.id')(sc.contractIds, params)}`,
    periodField: 'emissao',
    fields: [
      ...contractFields,
      { key: 'empenho', label: 'Empenho', type: 'text', expr: `e.number || '/' || e.year` },
      { key: 'exercicio', label: 'Exercício', type: 'number', expr: 'e.year' },
      { key: 'emissao', label: 'Emissão', type: 'date', expr: 'e.issued_on' },
      { key: 'tipo', label: 'Tipo', type: 'text', expr: 'e.kind' },
      { key: 'fonte', label: 'Fonte de recurso', type: 'text', expr: 'e.funding_source' },
      { key: 'natureza', label: 'Natureza da despesa', type: 'text', expr: 'e.expense_nature' },
      { key: 'empenhado', label: 'Empenhado', type: 'money', expr: 'b.committed_amount' },
      { key: 'liquidado', label: 'Liquidado', type: 'money', expr: 'b.liquidated_amount' },
      { key: 'pago', label: 'Pago', type: 'money', expr: 'b.paid_amount' },
      { key: 'saldo', label: 'Saldo', type: 'money', expr: 'b.available_amount' },
    ],
  },
  {
    code: 'pagamentos',
    title: 'Pagamentos',
    module: 'contracts.finance',
    permission: 'contracts:finance:read',
    area: 'contracts',
    from: `contracts.payments pg
      join contracts.contracts c on c.id = pg.contract_id
      join contracts.suppliers s on s.id = c.supplier_id
      join core.organizations o on o.id = c.organization_id
      left join core.organizational_units u on u.id = c.managing_unit_id`,
    scope: (sc, params) => `c.deleted_at is null and ${ids('c.id')(sc.contractIds, params)}`,
    periodField: 'pagamento',
    fields: [
      ...contractFields,
      { key: 'documento', label: 'Documento', type: 'text', expr: 'pg.document_number' },
      { key: 'pagamento', label: 'Data do pagamento', type: 'date', expr: 'pg.paid_on' },
      { key: 'situacao', label: 'Situação', type: 'text', expr: 'pg.status' },
      { key: 'bruto', label: 'Valor bruto', type: 'money', expr: 'pg.gross_amount' },
      { key: 'retido', label: 'Retido', type: 'money', expr: 'pg.withheld_amount' },
      { key: 'liquido', label: 'Valor líquido', type: 'money', expr: 'pg.net_amount' },
      { key: 'fonte', label: 'Fonte de recurso', type: 'text', expr: 'pg.funding_source' },
    ],
  },
  {
    code: 'ocorrencias',
    title: 'Ocorrências da fiscalização',
    module: 'contracts.inspection',
    permission: 'contracts:inspection:read',
    area: 'contracts',
    from: `contracts.contract_occurrences oc
      join contracts.contracts c on c.id = oc.contract_id
      join contracts.suppliers s on s.id = c.supplier_id
      join core.organizations o on o.id = c.organization_id
      left join core.organizational_units u on u.id = c.managing_unit_id`,
    scope: (sc, params) => `c.deleted_at is null and ${ids('c.id')(sc.contractIds, params)}`,
    periodField: 'identificada',
    fields: [
      ...contractFields,
      { key: 'ocorrencia', label: 'Ocorrência', type: 'text', expr: `oc.number || '/' || oc.year` },
      { key: 'tipo', label: 'Tipo', type: 'text', expr: 'oc.type' },
      { key: 'gravidade', label: 'Gravidade', type: 'text', expr: 'oc.severity' },
      { key: 'situacao', label: 'Situação', type: 'text', expr: 'oc.status' },
      { key: 'identificada', label: 'Identificada em', type: 'date', expr: 'oc.identified_on' },
      { key: 'prazo', label: 'Prazo', type: 'date', expr: 'oc.due_on' },
      { key: 'descricao', label: 'Descrição', type: 'text', expr: 'oc.description' },
    ],
  },
  {
    code: 'documentos',
    title: 'Documentos',
    module: 'contracts.documents',
    permission: 'contracts:document:read',
    area: 'documents',
    from: `contracts.document_index i
      left join contracts.document_categories dc on dc.id = i.category_id
      left join contracts.contracts c on c.id = i.contract_id
      left join core.organizational_units u on u.id = i.organizational_unit_id`,
    scope: (sc, params) => ids('i.id')(sc.documentIds, params),
    periodField: 'data',
    fields: [
      { key: 'protocolo', label: 'Protocolo', type: 'text', expr: 'i.protocol' },
      { key: 'titulo', label: 'Título', type: 'text', expr: 'i.title' },
      { key: 'tipo', label: 'Tipo', type: 'text', expr: 'i.kind' },
      { key: 'categoria', label: 'Categoria', type: 'text', expr: 'dc.name' },
      { key: 'origem', label: 'Origem', type: 'text', expr: 'i.source' },
      { key: 'contrato', label: 'Contrato', type: 'text', expr: 'c.number' },
      { key: 'unidade', label: 'Unidade', type: 'text', expr: 'u.name' },
      { key: 'data', label: 'Data do documento', type: 'date', expr: 'i.document_date' },
      { key: 'validade', label: 'Validade', type: 'date', expr: 'i.valid_until' },
      { key: 'versao', label: 'Versão', type: 'number', expr: 'i.version' },
      { key: 'atual', label: 'Versão atual', type: 'boolean', expr: 'i.is_current' },
      { key: 'acesso', label: 'Nível de acesso', type: 'text', expr: 'i.access_level' },
      { key: 'analise', label: 'Análise', type: 'text', expr: 'i.review_status' },
      { key: 'ciclo', label: 'Ciclo de vida', type: 'text', expr: 'i.lifecycle_status' },
    ],
  },
  {
    code: 'tarefas',
    title: 'Tarefas do fluxo genérico',
    module: 'contracts.workflows',
    permission: 'contracts:workflow:read',
    area: 'instances',
    from: `contracts.workflow_tasks t
      join contracts.workflow_instances w on w.id = t.instance_id
      join contracts.workflow_definitions d on d.id = w.definition_id
      join contracts.workflow_stages st on st.id = t.stage_id
      left join core.organizational_units u on u.id = w.organizational_unit_id`,
    scope: (sc, params) => ids('w.id')(sc.instanceIds, params),
    periodField: 'entrada',
    fields: [
      { key: 'processo', label: 'Processo', type: 'text', expr: 'w.number' },
      { key: 'assunto', label: 'Assunto', type: 'text', expr: 'w.title' },
      { key: 'modelo', label: 'Modelo', type: 'text', expr: 'd.name' },
      { key: 'etapa', label: 'Etapa', type: 'text', expr: 'st.name' },
      { key: 'situacao_tarefa', label: 'Situação da tarefa', type: 'text', expr: 't.status' },
      { key: 'situacao_processo', label: 'Situação do processo', type: 'text', expr: 'w.status' },
      { key: 'unidade', label: 'Unidade', type: 'text', expr: 'u.name' },
      {
        key: 'entrada',
        label: 'Entrada',
        type: 'date',
        expr: `(t.created_at at time zone 'America/Sao_Paulo')::date`,
      },
      { key: 'prazo', label: 'Prazo', type: 'date', expr: 't.due_on' },
      { key: 'resultado', label: 'Resultado', type: 'text', expr: 't.outcome' },
      {
        key: 'dias',
        label: 'Dias na etapa',
        type: 'number',
        expr: `round((extract(epoch from coalesce(t.decided_at, now()) - t.created_at) / 86400)::numeric, 1)`,
      },
    ],
  },
];

// ---------------------------------------------------------------------------------------------
// Definição vinda da tela (só chaves e valores)

export const BUILDER_OPERATORS = {
  eq: 'igual a',
  neq: 'diferente de',
  contains: 'contém',
  gte: 'a partir de',
  lte: 'até',
  in: 'é um de',
  empty: 'está vazio',
  not_empty: 'não está vazio',
} as const;
export type BuilderOperator = keyof typeof BUILDER_OPERATORS;

/** Operadores aceitos por tipo de campo. */
export const OPERATORS_BY_TYPE: Record<FieldType, BuilderOperator[]> = {
  text: ['eq', 'neq', 'contains', 'in', 'empty', 'not_empty'],
  enum: ['eq', 'neq', 'in', 'empty', 'not_empty'],
  number: ['eq', 'neq', 'gte', 'lte', 'empty', 'not_empty'],
  money: ['eq', 'gte', 'lte', 'empty', 'not_empty'],
  date: ['eq', 'gte', 'lte', 'empty', 'not_empty'],
  boolean: ['eq'],
};

export interface BuilderDefinition {
  dataset: string;
  fields: string[];
  filters: {
    field: string;
    op: BuilderOperator;
    value?: string | number | boolean | string[] | null;
  }[];
  groupBy?: string | null;
  /** Com agrupamento: soma dos campos numéricos ou de valor escolhidos. */
  sums?: string[];
  sort?: { field: string; dir: 'asc' | 'desc' }[];
  period?: { field?: string | null; start?: string | null; end?: string | null } | null;
  limit?: number;
}

export const BUILDER_MAX_ROWS = 5000;

export class BuilderError extends Error {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

export function datasetFor(code: string): BuilderDataset {
  const ds = BUILDER_DATASETS.find((d) => d.code === code);
  if (!ds) throw new BuilderError('dataset', 'conjunto de dados inexistente');
  return ds;
}

/** Campos do conjunto que quem lê pode usar (pela permissão de cada campo). */
export const allowedFields = (ds: BuilderDataset, permissions: Set<string>) =>
  ds.fields.filter((f) => !f.permission || permissions.has(f.permission));

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const NUM = /^-?\d+(\.\d+)?$/;

function value(field: BuilderField, raw: unknown, params: unknown[]): string {
  switch (field.type) {
    case 'date':
      if (typeof raw !== 'string' || !ISO.test(raw)) {
        throw new BuilderError(field.key, `${field.label}: data inválida (AAAA-MM-DD)`);
      }
      return `${p(params, raw)}::date`;
    case 'number':
    case 'money':
      if (!NUM.test(String(raw)))
        throw new BuilderError(field.key, `${field.label}: número inválido`);
      return `${p(params, String(raw))}::numeric`;
    case 'boolean':
      if (typeof raw !== 'boolean')
        throw new BuilderError(field.key, `${field.label}: use sim ou não`);
      return `${p(params, raw)}::boolean`;
    case 'enum':
      if (typeof raw !== 'string' || (field.options && !(raw in field.options))) {
        throw new BuilderError(field.key, `${field.label}: opção inválida`);
      }
      return `${p(params, raw)}::text`;
    default:
      if (typeof raw !== 'string' || raw.length > 200) {
        throw new BuilderError(field.key, `${field.label}: texto inválido`);
      }
      return `${p(params, raw)}::text`;
  }
}

/** Datas e valores saem em texto (sem fuso nem arredondamento de ponto flutuante). */
const output = (type: FieldType, expr: string) =>
  type === 'date' || type === 'money' ? `(${expr})::text` : expr;

export interface CompiledQuery {
  text: string;
  params: unknown[];
  columns: { key: string; label: string; type: FieldType; options?: Record<string, string> }[];
  limit: number;
}

/**
 * Monta a consulta a partir das chaves. Recusa campo inexistente ou sem permissão, operador que
 * não combina com o tipo e valor fora do formato.
 */
export function compileBuilder(def: BuilderDefinition, scope: ReportScope): CompiledQuery {
  const ds = datasetFor(def.dataset);
  const allowed = new Map(allowedFields(ds, scope.permissions).map((f) => [f.key, f]));
  const field = (key: string, where: string) => {
    const f = allowed.get(key);
    if (!f) throw new BuilderError(where, `campo "${key}" não existe ou não está liberado`);
    return f;
  };
  if (def.fields.length === 0) throw new BuilderError('fields', 'escolha ao menos um campo');
  const params: unknown[] = [];
  const where: string[] = [`(${ds.scope(scope, params)})`];

  for (const flt of def.filters ?? []) {
    const f = field(flt.field, 'filters');
    if (!OPERATORS_BY_TYPE[f.type].includes(flt.op)) {
      throw new BuilderError('filters', `${f.label}: operador não serve para este campo`);
    }
    switch (flt.op) {
      case 'empty':
        where.push(`${f.expr} is null`);
        break;
      case 'not_empty':
        where.push(`${f.expr} is not null`);
        break;
      case 'contains':
        if (typeof flt.value !== 'string' || !flt.value.trim()) {
          throw new BuilderError('filters', `${f.label}: informe o texto`);
        }
        where.push(
          `${f.expr} ilike ${p(params, `%${flt.value.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)} escape '\\'`,
        );
        break;
      case 'in': {
        const list = Array.isArray(flt.value) ? flt.value : [];
        if (list.length === 0 || list.length > 100) {
          throw new BuilderError('filters', `${f.label}: escolha de 1 a 100 valores`);
        }
        where.push(`${f.expr} in (${list.map((v) => value(f, v, params)).join(', ')})`);
        break;
      }
      default: {
        const op = { eq: '=', neq: '<>', gte: '>=', lte: '<=' }[flt.op];
        where.push(`${f.expr} ${op} ${value(f, flt.value, params)}`);
      }
    }
  }

  if (def.period && (def.period.start || def.period.end)) {
    const f = field(def.period.field || ds.periodField, 'period');
    if (f.type !== 'date') throw new BuilderError('period', 'o período usa um campo de data');
    if (def.period.start) where.push(`${f.expr} >= ${value(f, def.period.start, params)}`);
    if (def.period.end) where.push(`${f.expr} <= ${value(f, def.period.end, params)}`);
  }

  const limit = Math.min(Math.max(def.limit ?? 1000, 1), BUILDER_MAX_ROWS);
  const sortOf = (cols: { key: string; expr: string }[]) =>
    (def.sort ?? [])
      .map((s) => {
        const c = cols.find((x) => x.key === s.field);
        if (!c) throw new BuilderError('sort', `ordenação por campo que não está no relatório`);
        return `${c.expr} ${s.dir === 'desc' ? 'desc' : 'asc'} nulls last`;
      })
      .join(', ');

  if (def.groupBy) {
    const g = field(def.groupBy, 'groupBy');
    const sums = (def.sums ?? []).map((k) => {
      const f = field(k, 'sums');
      if (f.type !== 'number' && f.type !== 'money') {
        throw new BuilderError('sums', `${f.label}: só campos numéricos ou de valor são somados`);
      }
      return f;
    });
    const cols = [
      { key: g.key, label: g.label, type: g.type, options: g.options, expr: g.expr },
      { key: 'quantidade', label: 'Quantidade', type: 'number' as FieldType, expr: 'count(*)' },
      ...sums.map((f) => ({
        key: `soma_${f.key}`,
        label: `Soma de ${f.label.toLowerCase()}`,
        type: f.type,
        expr: `sum(${f.expr})`,
      })),
    ];
    const order = sortOf(cols.map((c) => ({ key: c.key === g.key ? g.key : c.key, expr: c.expr })));
    return {
      text: `select ${cols.map((c, i) => `${output(c.type, c.expr)} as c${i}`).join(', ')}
        from ${ds.from} where ${where.join(' and ')}
        group by 1 order by ${order || 'count(*) desc'} limit ${limit + 1}`,
      params,
      columns: cols.map(({ key, label, type, options }) => ({ key, label, type, options })),
      limit,
    };
  }

  const chosen = def.fields.map((k) => field(k, 'fields'));
  const order = sortOf(chosen.map((f) => ({ key: f.key, expr: f.expr })));
  return {
    text: `select ${chosen.map((f, i) => `${output(f.type, f.expr)} as c${i}`).join(', ')}
      from ${ds.from} where ${where.join(' and ')}
      ${order ? `order by ${order}` : ''} limit ${limit + 1}`,
    params,
    columns: chosen.map(({ key, label, type, options }) => ({ key, label, type, options })),
    limit,
  };
}

export interface BuilderResult {
  columns: CompiledQuery['columns'];
  rows: (string | number | boolean | null)[][];
  truncated: boolean;
}

/** Roda a definição com o alcance dado e devolve as linhas (até o limite). */
export async function runBuilder(
  q: ReportQuery,
  def: BuilderDefinition,
  scope: ReportScope,
): Promise<BuilderResult> {
  const c = compileBuilder(def, scope);
  const raw = await q<Record<string, unknown>>(c.text, c.params);
  const truncated = raw.length > c.limit;
  const rows = raw.slice(0, c.limit).map((r) =>
    c.columns.map((col, i) => {
      const v = r[`c${i}`];
      if (v === null || v === undefined) return null;
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      if (col.type === 'enum' && col.options && typeof v === 'string') return col.options[v] ?? v;
      if (typeof v === 'boolean') return v;
      if (col.type === 'number' && typeof v === 'string' && NUM.test(v)) return Number(v);
      return typeof v === 'number' ? v : String(v);
    }),
  );
  return { columns: c.columns, rows, truncated };
}

/** Resultado como seção tabular (PDF, XLSX e CSV usam o mesmo formato dos relatórios). */
export function builderSection(title: string, r: BuilderResult): ReportSection {
  return {
    title,
    columns: r.columns.map((c) => ({
      label: c.label,
      kind:
        c.type === 'money'
          ? 'money'
          : c.type === 'date'
            ? 'date'
            : c.type === 'number'
              ? 'number'
              : 'text',
    })),
    rows: r.rows.map((row) => row.map((v) => (typeof v === 'boolean' ? (v ? 'Sim' : 'Não') : v))),
    empty: 'Nenhum registro no filtro.',
    note: r.truncated ? 'Resultado limitado; refine os filtros para ver tudo.' : undefined,
  };
}
