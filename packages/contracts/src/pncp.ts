import { z } from 'zod';
import { keys } from './common.js';
import { CONTRACT_DOCUMENT_KINDS, INSTRUMENT_TYPES } from './contracts-domain.js';
import { INVOICE_KINDS } from './finance.js';

/**
 * Integração com o PNCP (fase 11): configuração do conector, autorização de cada entidade,
 * teste de conexão, tabelas de domínio e correspondências entre os valores locais e os códigos
 * do PNCP. Só gestão de contratos: contrato, termo, documentos, ata e instrumento de cobrança.
 */

export const PNCP_ENVIRONMENT_LABELS = {
  treinamento: 'Treinamento',
  producao: 'Produção',
} as const;
export type PncpEnvironmentName = keyof typeof PNCP_ENVIRONMENT_LABELS;

export const PNCP_CONNECTION_STATUSES = {
  nao_configurado: 'Não configurado',
  pendente_credencial: 'Pendente de credencial',
  em_homologacao: 'Em homologação (treinamento)',
  operacional: 'Operacional',
  atencao: 'Atenção',
  indisponivel: 'PNCP indisponível',
  credencial_invalida: 'Credencial inválida',
  desativado: 'Desativado',
} as const;
export type PncpConnectionStatus = keyof typeof PNCP_CONNECTION_STATUSES;

export const PNCP_CHECK_RESULTS = {
  ok: 'Tudo confirmado',
  falha: 'Falha',
  pendente_credencial: 'Pendente de credencial',
  credencial_invalida: 'Credencial inválida',
  nao_autorizado: 'Entidade não autorizada',
  indisponivel: 'PNCP indisponível',
} as const;
export type PncpCheckResult = keyof typeof PNCP_CHECK_RESULTS;

export const PNCP_AUTHORIZATION_BASIS_LABELS = {
  clausula_contratual: 'Cláusula do contrato com a NexMind',
  termo_autorizacao: 'Termo de autorização assinado',
  outro: 'Outro instrumento',
} as const;

/** Tabelas que o PNCP publica em serviço (atualizadas pelo worker) e as do manual. */
export const PNCP_DOMAIN_LABELS = {
  modalidade: 'Modalidades',
  amparo_legal: 'Amparos legais',
  tipo_contrato: 'Tipos de contrato',
  tipo_documento: 'Tipos de documento',
  tipo_instrumento_cobranca: 'Tipos de instrumento de cobrança',
  categoria_processo: 'Categorias do processo',
  tipo_termo_contrato: 'Tipos de termo de contrato',
  tipo_parte_ata: 'Partes da ata',
} as const;
export type PncpDomainName = keyof typeof PNCP_DOMAIN_LABELS;

/**
 * Domínios que precisam de correspondência: o valor local (tipo de instrumento, espécie do
 * documento, espécie da nota, categoria do contrato) e o código do PNCP. Sem correspondência,
 * a validação bloqueia o envio; a plataforma não adivinha o código.
 */
export const PNCP_MAPPED_DOMAINS = {
  tipo_contrato: { label: 'Tipo de instrumento → tipo de contrato', local: INSTRUMENT_TYPES },
  tipo_documento: {
    label: 'Espécie do documento → tipo de documento',
    local: CONTRACT_DOCUMENT_KINDS,
  },
  tipo_instrumento_cobranca: {
    label: 'Espécie da nota → tipo de instrumento de cobrança',
    local: INVOICE_KINDS,
  },
  /** Valores locais: as categorias de contrato do cliente (cadastro próprio). */
  categoria_processo: { label: 'Categoria do contrato → categoria do processo', local: null },
} as const;
export type PncpMappedDomain = keyof typeof PNCP_MAPPED_DOMAINS;

export const pncpConnectionUpdateSchema = z
  .object({
    environment: z.enum(keys(PNCP_ENVIRONMENT_LABELS)).optional(),
    active: z.boolean().optional(),
    segregateProduction: z.boolean().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();
export type PncpConnectionUpdate = z.infer<typeof pncpConnectionUpdateSchema>;

export interface PncpConnection {
  configured: boolean;
  environment: PncpEnvironmentName;
  status: PncpConnectionStatus;
  active: boolean;
  productionEnabled: boolean;
  productionEnabledAt: string | null;
  segregateProduction: boolean;
  lastCheckAt: string | null;
  lastCheckStatus: PncpCheckResult | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  consecutiveFailures: number;
  notes: string | null;
  manualVersion: string;
  portalUrl: string;
}

export const pncpAuthorizationInputSchema = z
  .object({
    organizationId: z.uuid('selecione a entidade'),
    basis: z.enum(keys(PNCP_AUTHORIZATION_BASIS_LABELS)),
    basisDescription: z
      .string()
      .trim()
      .min(5, 'descreva o instrumento que autoriza a publicação')
      .max(500),
    fileId: z.uuid().nullable().optional(),
    responsibleName: z.string().trim().min(3, 'informe quem autorizou').max(200),
    authorizedOn: z.iso.date('informe a data da autorização'),
  })
  .strict();
export type PncpAuthorizationInput = z.infer<typeof pncpAuthorizationInputSchema>;

export const pncpRevokeSchema = z
  .object({ reason: z.string().trim().min(10, 'explique o motivo (mínimo de 10)').max(500) })
  .strict();

export interface PncpAuthorization {
  id: string;
  organizationId: string;
  organizationName: string;
  cnpj: string;
  basis: keyof typeof PNCP_AUTHORIZATION_BASIS_LABELS;
  basisDescription: string;
  fileId: string | null;
  responsibleName: string;
  authorizedOn: string;
  verifiedTreinamentoAt: string | null;
  verifiedProducaoAt: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  createdAt: string;
}

export const pncpHealthCheckRequestSchema = z
  .object({ environment: z.enum(keys(PNCP_ENVIRONMENT_LABELS)).optional() })
  .strict();

export interface PncpHealthCheck {
  id: string;
  environment: PncpEnvironmentName;
  status: 'pendente' | 'concluido';
  result: PncpCheckResult | null;
  apiOk: boolean | null;
  loginOk: boolean | null;
  authorizedOk: boolean | null;
  authorizedCnpjs: Record<string, boolean>;
  message: string | null;
  httpStatus: number | null;
  durationMs: number | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface PncpDomainValue {
  domain: PncpDomainName;
  code: string;
  name: string;
  active: boolean;
  source: 'api' | 'manual';
  fetchedAt: string;
}

export const pncpMappingUpdateSchema = z
  .object({
    domain: z.enum(Object.keys(PNCP_MAPPED_DOMAINS) as [PncpMappedDomain, ...PncpMappedDomain[]]),
    localValue: z.string().trim().min(1).max(100),
    /** `null` remove a correspondência. */
    pncpCode: z.string().trim().min(1).max(20).nullable(),
  })
  .strict();
export type PncpMappingUpdate = z.infer<typeof pncpMappingUpdateSchema>;

export interface PncpMappingRow {
  domain: PncpMappedDomain;
  localValue: string;
  localLabel: string;
  pncpCode: string | null;
  pncpName: string | null;
  /** O código escolhido existe e está ativo no ambiente em uso. */
  valid: boolean;
}

export interface PncpMappings {
  environment: PncpEnvironmentName;
  items: PncpMappingRow[];
  missing: number;
}

/** Painel da plataforma (NexMind): situação de cada cliente e liberação de produção. */
export const pncpProductionEnableSchema = z
  .object({
    evidence: z
      .string()
      .trim()
      .min(20, 'registre os testes feitos em treinamento (mínimo de 20 caracteres)')
      .max(2000),
  })
  .strict();

// ---------------------------------------------------------------------------
// Consulta e importação (entrega 3)
// ---------------------------------------------------------------------------

/** Contrato publicado no PNCP, lido da consulta (o que o PNCP mostra, sem ajustes). */
export interface PncpPublishedContractView {
  controlNumber: string;
  cnpj: string;
  year: number;
  sequence: number;
  purchaseControlNumber: string | null;
  purchase: { cnpj: string; year: number; sequence: number } | null;
  number: string;
  process: string | null;
  typeId: string | null;
  typeName: string | null;
  supplierDocument: string | null;
  supplierPersonType: 'PJ' | 'PF' | 'PE' | null;
  supplierName: string | null;
  object: string;
  globalValue: string | null;
  signedOn: string | null;
  startsOn: string | null;
  endsOn: string | null;
  publishedAt: string | null;
  portalUrl: string;
}

export const PNCP_IMPORT_STATUSES = {
  vinculado: 'Já vinculado a um contrato',
  correspondente: 'Contrato local correspondente',
  novo: 'Não existe no NexContratos',
  fora_do_cliente: 'Órgão de fora deste cliente',
} as const;
export type PncpImportStatus = keyof typeof PNCP_IMPORT_STATUSES;

export interface PncpImportCandidate {
  contract: PncpPublishedContractView;
  status: PncpImportStatus;
  organizationId: string | null;
  localContractId: string | null;
  localContractNumber: string | null;
  supplierId: string | null;
}

export interface PncpPurchaseLookup {
  environment: PncpEnvironmentName;
  purchase: {
    controlNumber: string;
    cnpj: string;
    year: number;
    sequence: number;
    organizationName: string | null;
    modalityId: number | null;
    modalityName: string | null;
    object: string | null;
    process: string | null;
    srp: boolean;
    situation: string | null;
    portalUrl: string;
  };
  contracts: PncpImportCandidate[];
}

export interface PncpPublishedList {
  environment: PncpEnvironmentName;
  page: number;
  totalPages: number;
  total: number;
  items: PncpImportCandidate[];
}

export const pncpPublishedQuerySchema = z
  .object({
    organizationId: z.uuid('selecione a entidade'),
    from: z.iso.date('informe a data inicial'),
    to: z.iso.date('informe a data final'),
    page: z.coerce.number().int().min(1).max(1000).default(1),
  })
  .refine((v) => v.to >= v.from, { path: ['to'], message: 'a data final é anterior à inicial' })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 365, {
    path: ['to'],
    message: 'consulte no máximo um ano por vez',
  });

const controlNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9A-Z]{14}-2-\d{6}\/\d{4}$/, 'número de controle de contrato inválido');

export const pncpImportSchema = z
  .object({
    environment: z.enum(keys(PNCP_ENVIRONMENT_LABELS)),
    items: z
      .array(
        z.discriminatedUnion('action', [
          z.object({ controlNumber, action: z.literal('link'), contractId: z.uuid() }),
          z.object({
            controlNumber,
            action: z.literal('create'),
            categoryId: z.uuid('selecione a categoria'),
          }),
        ]),
      )
      .min(1, 'selecione ao menos um contrato')
      .max(50, 'importe no máximo 50 por vez'),
  })
  .strict();
export type PncpImportInput = z.infer<typeof pncpImportSchema>;

export interface PncpImportResult {
  items: {
    controlNumber: string;
    ok: boolean;
    action: 'link' | 'create';
    contractId: string | null;
    supplierCreated: boolean;
    message: string;
  }[];
}
