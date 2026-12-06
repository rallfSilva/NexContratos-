/**
 * Montagem do conteúdo enviado ao PNCP (Manual 2.6) a partir dos dados do NexContratos, com a
 * lista de pendências. Funções puras: quem chama lê o banco e entrega as fontes já resolvidas
 * (códigos do PNCP vindos das correspondências do cliente). Nada aqui adivinha código.
 */

export interface PncpIssue {
  field: string;
  message: string;
  /** `true`: impede o envio. `false`: só aviso. */
  blocking: boolean;
}

export interface PncpPurchaseKey {
  cnpj: string;
  year: number;
  sequence: number;
}

export interface PncpFileRef {
  fileId: string;
  title: string;
  /** Código do PNCP do tipo de documento (correspondência), ou `null` se faltar. */
  typeCode: string | null;
  mimeType: string;
  sizeBytes: number;
  status: string;
  sha256: string | null;
}

export const PNCP_FILE_MAX_BYTES = 30 * 1024 * 1024;
const PNCP_FILE_MIME = new Set([
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.spreadsheet',
  'image/jpeg',
  'image/png',
  'application/zip',
]);

class Issues {
  readonly list: PncpIssue[] = [];
  block(field: string, message: string): void {
    this.list.push({ field, message, blocking: true });
  }
  warn(field: string, message: string): void {
    this.list.push({ field, message, blocking: false });
  }
  required<T>(field: string, value: T | null | undefined, message: string): T | null {
    if (value === null || value === undefined || value === '') {
      this.block(field, message);
      return null;
    }
    return value;
  }
  max(field: string, value: string | null | undefined, max: number, label: string): void {
    if (value && value.length > max) this.block(field, `${label} passa de ${max} caracteres`);
  }
}

/** Arquivo que vai ao PNCP: guardado, verificado, formato aceito, até 30 MB, título até 50. */
export function checkFile(field: string, file: PncpFileRef | null): PncpIssue[] {
  const i = new Issues();
  if (!file) {
    i.block(field, 'o PNCP exige o arquivo do documento');
    return i.list;
  }
  if (file.status !== 'stored') i.block(field, 'arquivo ainda não verificado ou bloqueado');
  if (!PNCP_FILE_MIME.has(file.mimeType)) {
    i.block(field, `formato não aceito pelo PNCP (${file.mimeType})`);
  }
  if (file.sizeBytes > PNCP_FILE_MAX_BYTES) i.block(field, 'arquivo maior que 30 MB');
  if (!file.typeCode) {
    i.block(field, 'falta a correspondência do tipo de documento com a tabela do PNCP');
  }
  if (file.title.length > 50) i.warn(field, 'título do documento será cortado em 50 caracteres');
  return i.list;
}

const money = (v: string | null | undefined): number | null =>
  v === null || v === undefined || v === '' ? null : Math.round(Number(v) * 100) / 100;

// ---------------------------------------------------------------------------------- contrato

export interface PncpContractSource {
  cnpj: string;
  unitCode: string | null;
  purchase: PncpPurchaseKey | null;
  ataSequence: number | null;
  typeCode: string | null;
  categoryCode: string | null;
  number: string;
  year: number;
  processNumber: string | null;
  supplier: { document: string; personType: 'pj' | 'pf'; name: string };
  object: string;
  complementaryInfo: string | null;
  initialValue: string | null;
  globalValue: string;
  accumulatedValue: string | null;
  signedOn: string | null;
  startsOn: string;
  endsOn: string;
  fruitOfAccession: boolean;
  status: string;
}

export function buildContractBody(src: PncpContractSource): {
  body: Record<string, unknown>;
  issues: PncpIssue[];
} {
  const i = new Issues();
  if (src.status === 'draft' || src.status === 'cancelled') {
    i.block('status', 'contrato em rascunho ou cancelado não é publicado');
  }
  i.required(
    'pncpPurchase',
    src.purchase,
    'informe a contratação de origem no PNCP (CNPJ, ano e sequencial)',
  );
  i.required(
    'instrumentType',
    src.typeCode,
    'falta a correspondência do tipo de instrumento com o tipo de contrato do PNCP',
  );
  i.required(
    'categoryId',
    src.categoryCode,
    'falta a correspondência da categoria com a categoria do processo do PNCP',
  );
  i.required('processNumber', src.processNumber, 'informe o número do processo');
  i.required('unitCode', src.unitCode, 'informe o código PNCP da unidade ou da entidade');
  i.required('signedOn', src.signedOn, 'informe a data de assinatura');
  i.max('number', src.number, 50, 'o número do contrato');
  i.max('processNumber', src.processNumber, 50, 'o número do processo');
  i.max('object', src.object, 5120, 'o objeto');
  i.max('notes', src.complementaryInfo, 5120, 'a informação complementar');
  if (src.supplier.name.length > 100) {
    i.warn('supplier', 'razão social do fornecedor será cortada em 100 caracteres');
  }
  if (src.ataSequence && !src.purchase) {
    i.block('pncpAtaSequence', 'a ata exige a contratação de origem');
  }
  const body: Record<string, unknown> = {
    cnpjCompra: src.purchase?.cnpj,
    anoCompra: src.purchase?.year,
    sequencialCompra: src.purchase?.sequence,
    tipoContratoId: src.typeCode ? Number(src.typeCode) : undefined,
    numeroContratoEmpenho: src.number,
    anoContrato: src.year,
    processo: src.processNumber,
    categoriaProcessoId: src.categoryCode ? Number(src.categoryCode) : undefined,
    receita: false,
    codigoUnidade: src.unitCode,
    niFornecedor: src.supplier.document,
    tipoPessoaFornecedor: src.supplier.personType === 'pf' ? 'PF' : 'PJ',
    nomeRazaoSocialFornecedor: src.supplier.name.slice(0, 100),
    objetoContrato: src.object,
    informacaoComplementar: src.complementaryInfo ?? undefined,
    valorInicial: money(src.initialValue ?? src.globalValue),
    valorGlobal: money(src.globalValue),
    valorAcumulado: money(src.accumulatedValue) ?? undefined,
    dataAssinatura: src.signedOn,
    dataVigenciaInicio: src.startsOn,
    dataVigenciaFim: src.endsOn,
    frutoAdesao: src.fruitOfAccession,
  };
  if (src.ataSequence) body.sequencialAta = src.ataSequence;
  return { body: compact(body), issues: i.list };
}

// --------------------------------------------------------------------------------------- termo

export interface PncpTermSource {
  kind: 'termo_aditivo' | 'apostila' | string;
  status: string;
  number: number;
  summary: string | null;
  legalBasis: string | null;
  signedOn: string | null;
  qualifications: {
    acrescimoSupressao: boolean;
    vigencia: boolean;
    fornecedor: boolean;
    reajuste: boolean;
  };
  addedValue: string | null;
  newGlobalValue: string | null;
  addedDays: number | null;
  newEndsOn: string | null;
  supplier: { document: string; personType: 'pj' | 'pf'; name: string } | null;
}

export function buildTermBody(src: PncpTermSource): {
  body: Record<string, unknown>;
  issues: PncpIssue[];
} {
  const i = new Issues();
  const type = src.kind === 'termo_aditivo' ? 2 : src.kind === 'apostila' ? 3 : null;
  if (!type) i.block('kind', 'só termo aditivo e apostila vão ao PNCP');
  if (src.status !== 'formalizado') i.block('status', 'o termo precisa estar formalizado');
  i.required('signedOn', src.signedOn, 'informe a data de assinatura do termo');
  i.required('summary', src.summary, 'descreva o objeto do termo');
  i.max('summary', src.summary, 5120, 'o objeto do termo');
  const q = src.qualifications;
  const informative = !q.acrescimoSupressao && !q.vigencia && !q.fornecedor && !q.reajuste;
  const body: Record<string, unknown> = {
    tipoTermoContratoId: type,
    numeroTermoContrato: String(src.number),
    objetoTermoContrato: src.summary,
    dataAssinatura: src.signedOn,
    qualificacaoAcrescimoSupressao: q.acrescimoSupressao,
    qualificacaoVigencia: q.vigencia,
    qualificacaoFornecedor: q.fornecedor,
    qualificacaoReajuste: q.reajuste,
    qualificacaoInformativo: informative,
    fundamentoLegal: src.legalBasis ?? undefined,
    valorAcrescido: money(src.addedValue) ?? undefined,
    valorGlobal: money(src.newGlobalValue) ?? undefined,
    prazoAditadoDias: src.addedDays ?? undefined,
    dataVigenciaFim: src.newEndsOn ?? undefined,
  };
  if (q.fornecedor && src.supplier) {
    body.niFornecedor = src.supplier.document;
    body.tipoPessoaFornecedor = src.supplier.personType === 'pf' ? 'PF' : 'PJ';
    body.nomeRazaoSocialFornecedor = src.supplier.name.slice(0, 100);
  }
  return { body: compact(body), issues: i.list };
}

// --------------------------------------------------------------------- instrumento de cobrança

export interface PncpInvoiceSource {
  kind: string;
  typeCode: string | null;
  number: string;
  series: string;
  accessKey: string | null;
  issuedOn: string;
  description: string | null;
  status: string;
}

export function buildInvoiceBody(src: PncpInvoiceSource): {
  body: Record<string, unknown>;
  issues: PncpIssue[];
} {
  const i = new Issues();
  i.required(
    'kind',
    src.typeCode,
    'falta a correspondência da espécie da nota com o tipo de instrumento de cobrança do PNCP',
  );
  if (src.status === 'cancelada' || src.status === 'recusada') {
    i.block('status', 'nota cancelada ou recusada não é publicada');
  }
  const key = src.accessKey?.replace(/\D/g, '') ?? null;
  if (src.kind === 'nfe' && (!key || key.length !== 44)) {
    i.block('accessKey', 'NF-e exige a chave de acesso com 44 dígitos');
  }
  const number = src.series ? `${src.number}/${src.series}` : src.number;
  i.max('number', number, 30, 'o número do documento');
  const body = {
    tipoInstrumentoCobrancaId: src.typeCode ? Number(src.typeCode) : undefined,
    numeroInstrumentoCobranca: number,
    chaveNFe: src.kind === 'nfe' ? (key ?? undefined) : undefined,
    dataEmissaoDocumento: src.issuedOn,
    observacao: src.description?.slice(0, 500) ?? undefined,
  };
  return { body: compact(body), issues: i.list };
}

// ----------------------------------------------------------------------------------------- ata

export interface PncpAtaSource {
  role: string;
  status: string;
  purchase: PncpPurchaseKey | null;
  number: string;
  year: number;
  signedOn: string | null;
  startsOn: string;
  endsOn: string;
  allowsAccession: boolean;
  parties: { kind: 1 | 2 | 3; cnpj: string | null; unitCode: string | null }[];
}

export function buildAtaBody(src: PncpAtaSource): {
  body: Record<string, unknown>;
  issues: PncpIssue[];
} {
  const i = new Issues();
  if (src.role !== 'gerenciador') {
    i.block('role', 'só o órgão gerenciador publica a ata no PNCP');
  }
  if (src.status === 'rascunho' || src.status === 'cancelada') {
    i.block('status', 'ata em preparação ou cancelada não é publicada');
  }
  i.required(
    'pncpPurchase',
    src.purchase,
    'informe a contratação de origem no PNCP (CNPJ, ano e sequencial)',
  );
  i.required('signedOn', src.signedOn, 'informe a data de assinatura da ata');
  i.max('number', src.number, 50, 'o número da ata');
  for (const [n, p] of src.parties.entries()) {
    if (!p.cnpj) i.block(`parties.${n}`, 'parte da ata sem CNPJ');
    if (!p.unitCode) i.warn(`parties.${n}`, 'parte da ata sem código de unidade no PNCP');
  }
  const body = {
    numeroAtaRegistroPreco: src.number,
    anoAta: src.year,
    dataAssinatura: src.signedOn,
    dataVigenciaInicio: src.startsOn,
    dataVigenciaFim: src.endsOn,
    possibilidadeAdesao: src.allowsAccession,
    partesEnvolvidas: src.parties.map((p) => ({
      tipoParteEnvolvidaId: p.kind,
      cnpj: p.cnpj,
      codigoUnidadeCompradora: p.unitCode ?? undefined,
    })),
  };
  return { body: compact(body), issues: i.list };
}

/** Justificativa de retificação e exclusão: obrigatória, de 10 a 255 caracteres. */
export function checkJustification(value: string | null | undefined): PncpIssue[] {
  const v = value?.trim() ?? '';
  return v.length >= 10 && v.length <= 255
    ? []
    : [{ field: 'justification', message: 'justificativa de 10 a 255 caracteres', blocking: true }];
}

/** Remove chaves `undefined` (objetos aninhados e listas incluídos). */
function compact<T>(value: T): T {
  if (Array.isArray(value)) return value.map(compact) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, compact(v)]),
    ) as T;
  }
  return value;
}

/** JSON canônico (chaves ordenadas) para o hash da autorização. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
