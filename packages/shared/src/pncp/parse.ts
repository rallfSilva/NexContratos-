/**
 * Leitura das respostas de consulta do PNCP (API PNCP e API de Consultas). As duas devolvem o
 * contrato com nomes quase iguais: a de consulta traz objetos (`tipoContrato: {id, nome}`), a de
 * inclusão traz os ids (`tipoContratoId`). Aqui as duas formas viram um só registro.
 */

export interface PncpPurchaseRef {
  cnpj: string;
  year: number;
  sequence: number;
}

export interface PncpPublishedContract {
  controlNumber: string;
  cnpj: string;
  year: number;
  sequence: number;
  purchase: PncpPurchaseRef | null;
  purchaseControlNumber: string | null;
  number: string;
  process: string | null;
  typeId: string | null;
  typeName: string | null;
  categoryId: string | null;
  unitCode: string | null;
  supplierDocument: string | null;
  supplierPersonType: 'PJ' | 'PF' | 'PE' | null;
  supplierName: string | null;
  object: string;
  complementaryInfo: string | null;
  initialValue: string | null;
  globalValue: string | null;
  signedOn: string | null;
  startsOn: string | null;
  endsOn: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
}

export interface PncpPurchaseSummary extends PncpPurchaseRef {
  controlNumber: string;
  organizationName: string | null;
  modalityId: number | null;
  modalityName: string | null;
  object: string | null;
  process: string | null;
  srp: boolean;
  situation: string | null;
}

type Raw = Record<string, unknown>;

const obj = (v: unknown): Raw | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null;
const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};
const int = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(str(v));
  return Number.isInteger(n) && n > 0 ? n : null;
};
const money = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(2) : null;
};
const day = (v: unknown): string | null => {
  const s = str(v);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};
const doc = (v: unknown): string | null => {
  const s = str(v)
    ?.replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase();
  return s || null;
};

/** `CNPJ-1-000045/2026` (contratação) ou `CNPJ-2-000012/2026` (contrato). */
export function parsePncpControlNumber(
  value: string | null | undefined,
): (PncpPurchaseRef & { kind: number }) | null {
  const m = /^([0-9A-Z]{14})-(\d)-(\d{1,6})\/(\d{4})$/.exec((value ?? '').trim().toUpperCase());
  if (!m) return null;
  return { cnpj: m[1]!, kind: Number(m[2]), sequence: Number(m[3]), year: Number(m[4]) };
}

export function parsePncpContract(raw: unknown): PncpPublishedContract | null {
  const r = obj(raw);
  if (!r) return null;
  const orgao = obj(r.orgaoEntidade);
  const control = str(r.numeroControlePNCP) ?? str(r.numeroControlePncp);
  const parsed = parsePncpControlNumber(control);
  const cnpj = doc(orgao?.cnpj) ?? parsed?.cnpj ?? null;
  const year = int(r.anoContrato) ?? parsed?.year ?? null;
  const sequence = int(r.sequencialContrato) ?? parsed?.sequence ?? null;
  if (!cnpj || !year || !sequence) return null;
  const purchaseControl = str(r.numeroControlePncpCompra) ?? str(r.numeroControlePNCPCompra);
  const fromControl = parsePncpControlNumber(purchaseControl);
  const purchaseCnpj = doc(r.cnpjCompra) ?? fromControl?.cnpj ?? null;
  const purchaseYear = int(r.anoCompra) ?? fromControl?.year ?? null;
  const purchaseSeq = int(r.sequencialCompra) ?? fromControl?.sequence ?? null;
  const tipo = obj(r.tipoContrato);
  const categoria = obj(r.categoriaProcesso);
  const unidade = obj(r.unidadeOrgao);
  const personType = str(r.tipoPessoa) ?? str(r.tipoPessoaFornecedor);
  return {
    controlNumber: control ?? `${cnpj}-2-${String(sequence).padStart(6, '0')}/${year}`,
    cnpj,
    year,
    sequence,
    purchase:
      purchaseCnpj && purchaseYear && purchaseSeq
        ? { cnpj: purchaseCnpj, year: purchaseYear, sequence: purchaseSeq }
        : null,
    purchaseControlNumber: purchaseControl,
    number: str(r.numeroContratoEmpenho) ?? String(sequence),
    process: str(r.processo),
    typeId: str(tipo?.id) ?? str(r.tipoContratoId),
    typeName: str(tipo?.nome),
    categoryId: str(categoria?.id) ?? str(r.categoriaProcessoId),
    unitCode: str(unidade?.codigoUnidade) ?? str(r.codigoUnidade),
    supplierDocument: doc(r.niFornecedor),
    supplierPersonType:
      personType === 'PJ' || personType === 'PF' || personType === 'PE' ? personType : null,
    supplierName: str(r.nomeRazaoSocialFornecedor),
    object: str(r.objetoContrato) ?? '',
    complementaryInfo: str(r.informacaoComplementar),
    initialValue: money(r.valorInicial),
    globalValue: money(r.valorGlobal),
    signedOn: day(r.dataAssinatura),
    startsOn: day(r.dataVigenciaInicio),
    endsOn: day(r.dataVigenciaFim),
    publishedAt: str(r.dataPublicacaoPncp),
    updatedAt: str(r.dataAtualizacao) ?? str(r.dataAtualizacaoGlobal),
  };
}

export function parsePncpPurchase(raw: unknown): PncpPurchaseSummary | null {
  const r = obj(raw);
  if (!r) return null;
  const orgao = obj(r.orgaoEntidade);
  const control = str(r.numeroControlePNCP);
  const parsed = parsePncpControlNumber(control);
  const cnpj = doc(orgao?.cnpj) ?? parsed?.cnpj ?? null;
  const year = int(r.anoCompra) ?? parsed?.year ?? null;
  const sequence = int(r.sequencialCompra) ?? parsed?.sequence ?? null;
  if (!cnpj || !year || !sequence) return null;
  return {
    cnpj,
    year,
    sequence,
    controlNumber: control ?? `${cnpj}-1-${String(sequence).padStart(6, '0')}/${year}`,
    organizationName: str(orgao?.razaoSocial),
    modalityId: int(r.modalidadeId),
    modalityName: str(r.modalidadeNome),
    object: str(r.objetoCompra),
    process: str(r.processo),
    srp: r.srp === true,
    situation: str(r.situacaoCompraNome),
  };
}

/**
 * Origem local da contratação a partir da modalidade do PNCP (tabela de modalidades do manual:
 * 1 e 13 leilão, 2 diálogo competitivo, 3 concurso, 4 e 5 concorrência, 6 e 7 pregão,
 * 8 dispensa, 9 inexigibilidade). As demais (credenciamento, pré-qualificação, manifestação de
 * interesse) ficam como "outra hipótese legal" para a pessoa revisar.
 */
export function procurementFromModality(id: number | null): {
  origin: 'licitacao' | 'dispensa' | 'inexigibilidade' | 'outra';
  modality: 'pregao' | 'concorrencia' | 'concurso' | 'leilao' | 'dialogo_competitivo' | null;
} {
  switch (id) {
    case 1:
    case 13:
      return { origin: 'licitacao', modality: 'leilao' };
    case 2:
      return { origin: 'licitacao', modality: 'dialogo_competitivo' };
    case 3:
      return { origin: 'licitacao', modality: 'concurso' };
    case 4:
    case 5:
      return { origin: 'licitacao', modality: 'concorrencia' };
    case 6:
    case 7:
      return { origin: 'licitacao', modality: 'pregao' };
    case 8:
      return { origin: 'dispensa', modality: null };
    case 9:
      return { origin: 'inexigibilidade', modality: null };
    default:
      return { origin: 'outra', modality: null };
  }
}
