import { z } from 'zod';

/**
 * NexMind AI (fase 12): configuração do órgão, situação do serviço e consumo.
 * A chave do provedor é da plataforma; o órgão liga funcionalidades, define limites, retenção e
 * aceita o termo.
 */

export const AI_FEATURE_LABELS = {
  assistente: 'Assistente',
  documentos: 'Busca por sentido nos documentos',
  analise: 'Análise de contratos e documentos',
  minutas: 'Minutas assistidas',
  sugestoes: 'Sugestões de pontos de atenção',
} as const;
export type AiFeatureName = keyof typeof AI_FEATURE_LABELS;
const FEATURES = Object.keys(AI_FEATURE_LABELS) as [AiFeatureName, ...AiFeatureName[]];

export const AI_BLOCK_REASON_LABELS = {
  modulo_inativo: 'Fora do plano',
  nao_configurado: 'Serviço não configurado',
  termo_pendente: 'Termo não aceito',
  funcionalidade_desligada: 'Funcionalidade desligada',
  bloqueado_plataforma: 'Suspenso pela NexMind',
  sem_preco: 'Sem preço cadastrado',
  sem_orcamento: 'Sem orçamento definido',
  orcamento_esgotado: 'Orçamento do mês atingido',
  limite_pessoa: 'Limite da pessoa atingido',
  limite_minuto: 'Muitos pedidos por minuto',
  recusa: 'Recusado pelo modelo',
  limite_provedor: 'Limite do provedor',
  indisponivel: 'Provedor indisponível',
  requisicao_invalida: 'Pedido recusado pelo provedor',
} as const;

export const AI_REQUEST_STATUS_LABELS = {
  ok: 'Concluída',
  erro: 'Erro',
  bloqueado: 'Barrada antes do envio',
} as const;
export type AiRequestStatus = keyof typeof AI_REQUEST_STATUS_LABELS;

export interface AiTerms {
  version: string;
  title: string;
  paragraphs: string[];
}

export interface AiSettingsView {
  features: AiFeatureName[];
  monthlyBudgetBrl: number;
  perUserMonthlyBrl: number | null;
  perUserPerMinute: number;
  allowRestricted: boolean;
  conversationRetentionDays: number;
  termsVersion: string | null;
  termsAcceptedAt: string | null;
  termsAcceptedBy: { id: string; name: string } | null;
  termsCurrent: boolean;
  platformBlocked: boolean;
  platformBlockedReason: string | null;
}

export const aiSettingsUpdateSchema = z
  .object({
    features: z.array(z.enum(FEATURES)).max(FEATURES.length).optional(),
    monthlyBudgetBrl: z.number().min(0).max(10_000_000).optional(),
    perUserMonthlyBrl: z.number().min(0).max(10_000_000).nullable().optional(),
    perUserPerMinute: z.number().int().min(1).max(120).optional(),
    allowRestricted: z.boolean().optional(),
    conversationRetentionDays: z.number().int().min(0).max(365).optional(),
  })
  .strict();
export type AiSettingsUpdate = z.infer<typeof aiSettingsUpdateSchema>;

export const aiTermsAcceptSchema = z
  .object({ version: z.string().min(1).max(40), confirm: z.literal(true) })
  .strict();

/** Situação do serviço para a pessoa: o que está ligado e, se não, por quê. */
export interface AiStatus {
  moduleEnabled: boolean;
  textConfigured: boolean;
  embeddingConfigured: boolean;
  termsAccepted: boolean;
  platformBlocked: boolean;
  /** Funcionalidades ligadas no órgão e que a pessoa pode usar. */
  features: { feature: AiFeatureName; enabled: boolean; allowed: boolean }[];
  /** Motivo geral, quando nada pode ser usado. */
  blockedReason: keyof typeof AI_BLOCK_REASON_LABELS | null;
  blockedMessage: string | null;
}

export interface AiUsageSummary {
  month: string;
  budgetBrl: number;
  spentBrl: number;
  requests: number;
  errors: number;
  blocked: number;
  priceMissing: number;
  byFeature: { feature: AiFeatureName; requests: number; costBrl: number }[];
  byPerson: { userId: string | null; name: string; requests: number; costBrl: number }[];
  byModel: {
    provider: string | null;
    model: string | null;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    costBrl: number;
  }[];
  recent: {
    id: string;
    createdAt: string;
    feature: AiFeatureName;
    operation: string;
    person: string | null;
    model: string | null;
    status: AiRequestStatus;
    errorKind: string | null;
    costBrl: number;
    durationMs: number | null;
  }[];
}

export const aiUsageQuerySchema = z
  .object({
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
  })
  .strict();

// ------------------------------------------------------------------------- Painel NexMind

export const aiPriceInputSchema = z
  .object({
    provider: z.string().trim().min(2).max(40),
    model: z.string().trim().min(2).max(80),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .default('USD'),
    inputPerMTok: z.number().min(0).max(10_000),
    outputPerMTok: z.number().min(0).max(10_000),
    cacheReadPerMTok: z.number().min(0).max(10_000).default(0),
    cacheWritePerMTok: z.number().min(0).max(10_000).default(0),
    validFrom: z.iso.date(),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

export const aiExchangeRateInputSchema = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    validFrom: z.iso.date(),
    rateBrl: z.number().positive().max(1_000),
  })
  .strict();

export const aiPlatformBlockSchema = z
  .object({ reason: z.string().trim().min(10).max(500) })
  .strict();

// ------------------------------------------------------------- Busca por sentido (entrega 2)

export const AI_INDEX_STATUS_LABELS = {
  pendente: 'Pendente',
  indexado: 'Indexado',
  somente_texto: 'Só busca por palavras',
  sem_texto: 'Sem texto',
  falha: 'Falha',
} as const;
export type AiIndexStatusName = keyof typeof AI_INDEX_STATUS_LABELS;

export const aiDocumentSearchQuerySchema = z
  .object({
    q: z.string().trim().min(3).max(500),
    contractId: z.uuid().optional(),
    supplierId: z.uuid().optional(),
    priceRegistrationId: z.uuid().optional(),
    categoryId: z.uuid().optional(),
    kind: z.string().trim().max(60).optional(),
    source: z.enum(['contrato', 'fornecedor', 'ata', 'evidencia', 'avulso']).optional(),
    /** Só a base normativa do órgão (documentos avulsos do tipo "normativo"). */
    normative: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    limit: z.coerce.number().int().min(1).max(30).default(10),
  })
  .strict();
export type AiDocumentSearchQuery = z.infer<typeof aiDocumentSearchQuerySchema>;

export interface AiDocumentPassage {
  chunkId: string;
  pageStart: number | null;
  pageEnd: number | null;
  /** Trecho com CPF mascarado. */
  excerpt: string;
}

export interface AiDocumentSearchHit {
  documentId: string;
  protocol: string;
  title: string;
  kind: string;
  accessLevel: 'interno' | 'restrito' | 'sigiloso';
  documentDate: string | null;
  score: number;
  passages: AiDocumentPassage[];
}

export interface AiDocumentSearchResult {
  /** `sentido`: vetorial + palavras; `palavras`: só palavras (IA indisponível ou bloqueada). */
  mode: 'sentido' | 'palavras';
  /** Por que a busca caiu para palavras, quando caiu. */
  notice: string | null;
  items: AiDocumentSearchHit[];
}

export interface AiIndexOverview {
  embeddingConfigured: boolean;
  embeddingModel: string | null;
  /** Documentos vigentes com texto ainda sem situação de indexação. */
  notQueued: number;
  byStatus: { status: AiIndexStatusName; documents: number }[];
  /** Fragmentos com embedding de outro modelo (precisam reindexar). */
  outdatedChunks: number;
  failures: {
    documentId: string;
    protocol: string;
    title: string;
    status: AiIndexStatusName;
    detail: string | null;
    updatedAt: string;
  }[];
}

export const aiReindexSchema = z
  .object({ scope: z.enum(['pendentes', 'falhas', 'modelo', 'todos']) })
  .strict();
export type AiReindexScope = z.infer<typeof aiReindexSchema>['scope'];

// ------------------------------------------------------------------- Assistente (entrega 3)

export const AI_CONTEXT_LABELS = {
  contrato: 'Contrato',
  ata: 'Ata de registro de preços',
  fornecedor: 'Fornecedor',
  documento: 'Documento',
} as const;
export type AiContextType = keyof typeof AI_CONTEXT_LABELS;

export const AI_SOURCE_TYPE_LABELS = {
  contrato: 'Contrato',
  ocorrencia: 'Ocorrência',
  nota_fiscal: 'Nota fiscal',
  certidao: 'Certidão de fornecedor',
  alteracao: 'Alteração contratual',
  item_ata: 'Item de ata',
  tarefa: 'Tarefa',
  documento: 'Documento',
} as const;
export type AiSourceType = keyof typeof AI_SOURCE_TYPE_LABELS;

/** Fonte conferida pelo servidor: só registros e trechos entregues ao modelo nesta resposta. */
export interface AiSource {
  ref: string;
  type: AiSourceType;
  id: string;
  label: string;
  /** Link interno montado pelo servidor a partir do id. */
  href: string | null;
  pageStart: number | null;
  pageEnd: number | null;
}

export interface AiToolLog {
  name: string;
  input: unknown;
  records: number;
  error: string | null;
}

export interface AiMessageView {
  id: string;
  role: 'pessoa' | 'assistente';
  content: string;
  status: 'ok' | 'erro' | 'bloqueado';
  sources: AiSource[];
  tools: AiToolLog[];
  flags: {
    /** Citações a fontes que o modelo não recebeu (removidas do texto). */
    removedCitations?: number;
    /** Havia registros, mas a resposta não citou nenhum. */
    noSources?: boolean;
    /** Links externos ou imagens tirados da resposta. */
    removedLinks?: number;
  };
  feedback: 'ajudou' | 'nao_ajudou' | null;
  createdAt: string;
}

export interface AiConversationSummary {
  id: string;
  title: string;
  contextType: AiContextType | null;
  contextId: string | null;
  contextLabel: string | null;
  createdAt: string;
  lastMessageAt: string;
}

export interface AiConversationView extends AiConversationSummary {
  messages: AiMessageView[];
  /** Dias até a conversa ser apagada pela retenção do órgão. */
  retentionDays: number;
}

export const aiConversationCreateSchema = z
  .object({
    contextType: z.enum(['contrato', 'ata', 'fornecedor', 'documento']).optional(),
    contextId: z.uuid().optional(),
  })
  .strict()
  .refine((v) => !!v.contextType === !!v.contextId, {
    message: 'Informe o tipo e o registro do contexto juntos.',
    path: ['contextId'],
  });

export const aiAskSchema = z.object({ question: z.string().trim().min(2).max(2_000) }).strict();

export const aiFeedbackSchema = z
  .object({
    feedback: z.enum(['ajudou', 'nao_ajudou']),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

/** Eventos da resposta em streaming (uma linha JSON por evento). */
export type AiStreamEvent =
  | { type: 'texto'; delta: string }
  /** A IA vai consultar: o texto parcial anterior deve ser descartado. */
  | { type: 'consulta'; tool: string }
  | { type: 'fim'; message: AiMessageView }
  | { type: 'erro'; detail: string; message: AiMessageView | null };

// ---------------------------------------------------------------------------------------------
// Entrega 4: análises de contrato e documento
// ---------------------------------------------------------------------------------------------

export const AI_ANALYSIS_KIND_LABELS = {
  resumo: 'Resumo',
  clausulas: 'Cláusulas por tema',
  comparacao: 'Comparação de versões',
  extracao: 'Sugestão de campos',
  pontos_atencao: 'Sugestão de pontos de atenção',
} as const;
export type AiAnalysisKind = keyof typeof AI_ANALYSIS_KIND_LABELS;
export type AiAnalysisEntity = 'contrato' | 'documento';

/** Temas das cláusulas (lista fechada; o modelo não cria tema). */
export const AI_CLAUSE_THEME_LABELS = {
  obrigacoes: 'Obrigações',
  prazos: 'Prazos',
  garantias: 'Garantias',
  penalidades: 'Penalidades',
  medicao: 'Medição',
  pagamento: 'Pagamento',
  reajuste: 'Reajuste',
  repactuacao: 'Repactuação',
  reequilibrio: 'Reequilíbrio',
  extincao: 'Extinção',
  fiscalizacao: 'Fiscalização',
} as const;
export type AiClauseTheme = keyof typeof AI_CLAUSE_THEME_LABELS;

/** Seções do resumo tiradas do texto (os dados cadastrais vêm do sistema). */
export const AI_SUMMARY_SECTION_LABELS = {
  objeto: 'Objeto descrito no documento',
  obrigacoes_contratada: 'Obrigações da contratada',
  obrigacoes_contratante: 'Obrigações da contratante',
  prazos: 'Prazos',
  penalidades: 'Penalidades',
} as const;
export type AiSummarySection = keyof typeof AI_SUMMARY_SECTION_LABELS;

/** Afirmação com as referências conferidas (T = trecho do documento; D = bloco da comparação). */
export interface AiCitedItem {
  text: string;
  refs: string[];
}

/** Dado lido do sistema (nunca do modelo). */
export interface AiFact {
  label: string;
  value: string | null;
}

export interface AiAnalysisDocument {
  id: string;
  protocol: string;
  title: string;
  version: number;
}

export interface AiSummaryOutput {
  kind: 'resumo';
  facts: AiFact[];
  document: AiAnalysisDocument | null;
  sections: { section: AiSummarySection; items: AiCitedItem[] }[];
}

export interface AiClauseItem extends AiCitedItem {
  theme: AiClauseTheme;
  /** Merece revisão humana (nunca um juízo de legalidade). */
  review: boolean;
  reviewReason: string | null;
}

export interface AiClausesOutput {
  kind: 'clausulas';
  document: AiAnalysisDocument | null;
  items: AiClauseItem[];
  /** Temas procurados e não achados no texto. */
  missingThemes: AiClauseTheme[];
}

export interface AiDiffBlock {
  ref: string;
  change: 'incluido' | 'removido' | 'alterado';
  before: string | null;
  after: string | null;
  pageBefore: number | null;
  pageAfter: number | null;
}

export interface AiComparisonOutput {
  kind: 'comparacao';
  before: AiAnalysisDocument;
  after: AiAnalysisDocument;
  /** Diferenças achadas pelo algoritmo (o modelo só resume). */
  blocks: AiDiffBlock[];
  totalBlocks: number;
  summary: AiCitedItem[];
  /** Valores do contrato pelo livro de valores, quando o documento é de contrato. */
  facts: AiFact[];
}

export interface AiExtractionOutput {
  kind: 'extracao';
  document: AiAnalysisDocument;
  /** Campos gravados como sugestão (aguardam confirmação na tela do documento). */
  fieldIds: string[];
  suggested: number;
  /** Sugestões descartadas pelo servidor: trecho ou valor não conferem com o texto. */
  discarded: number;
}

export interface AiAttentionSuggestion extends AiCitedItem {
  title: string;
  category: 'prazo' | 'financeiro' | 'execucao' | 'documental' | 'governanca';
  level: 'informativo' | 'baixo' | 'moderado' | 'alto' | 'critico';
  suggestion: string;
  confidence: 'alta' | 'media' | 'baixa';
}

export interface AiAttentionOutput {
  kind: 'pontos_atencao';
  suggestions: AiAttentionSuggestion[];
}

export type AiAnalysisOutput =
  AiSummaryOutput | AiClausesOutput | AiComparisonOutput | AiExtractionOutput | AiAttentionOutput;

export interface AiAnalysisView {
  id: string;
  kind: AiAnalysisKind;
  entityType: AiAnalysisEntity;
  entityId: string;
  entityLabel: string;
  status: 'concluida' | 'falha';
  output: AiAnalysisOutput | null;
  sources: AiSource[];
  flags: {
    /** Referências que o modelo inventou (removidas). */
    removedCitations?: number;
    /** Itens sem nenhuma referência válida (removidos). */
    removedItems?: number;
    /** Só parte do texto coube no envio. */
    truncated?: boolean;
    /** Sem texto do documento: só dados do sistema. */
    noText?: boolean;
    /** A pessoa não vê algum documento usado: a análise não é exibida. */
    hidden?: boolean;
  };
  notice: string | null;
  error: string | null;
  model: string | null;
  promptVersion: string;
  /** Devolvida do registro (mesma entrada e mesma instrução), sem nova chamada. */
  reused: boolean;
  /** Sugestões de pontos de atenção já aceitas: posição da sugestão e id do ponto. */
  accepted: { index: number; pointId: string }[];
  requestedBy: string;
  createdAt: string;
}

export const aiAnalysisRequestSchema = z
  .object({
    kind: z.enum(['resumo', 'clausulas', 'comparacao', 'extracao', 'pontos_atencao']),
    entityType: z.enum(['contrato', 'documento']),
    entityId: z.uuid(),
    /** Comparação: outro documento do mesmo contrato (padrão: versão anterior). */
    otherDocumentId: z.uuid().optional(),
    /** Refaz mesmo com uma análise igual registrada. */
    redo: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.entityType === 'documento'
        ? v.kind !== 'pontos_atencao'
        : ['resumo', 'clausulas', 'pontos_atencao'].includes(v.kind),
    {
      message:
        'Comparação e sugestão de campos são feitas a partir de um documento; pontos de atenção, a partir de um contrato.',
      path: ['kind'],
    },
  );
export type AiAnalysisRequest = z.infer<typeof aiAnalysisRequestSchema>;

export const aiAnalysisListQuerySchema = z
  .object({ entityType: z.enum(['contrato', 'documento']), entityId: z.uuid() })
  .strict();

// Minutas assistidas (fase 12, entrega 6) -------------------------------------------------------

export const AI_DRAFT_KIND_LABELS = {
  comunicacao_contratada: 'Comunicação à contratada',
  pedido_esclarecimento: 'Pedido de esclarecimento',
  resumo_alteracoes: 'Resumo de alterações do contrato',
  relatorio_acompanhamento: 'Relatório de acompanhamento',
} as const;
export type AiDraftKind = keyof typeof AI_DRAFT_KIND_LABELS;

/** Aviso fixo de toda minuta: a IA redige, a pessoa revisa e assina fora do sistema. */
export const AI_DRAFT_NOTICE =
  'Minuta elaborada com apoio de IA a partir dos registros do sistema. Revise todo o texto, complete os trechos marcados com [preencher: ...] e confira valores e datas antes de usar. Nada é enviado, assinado ou publicado pelo sistema.';

export interface AiDraftSummary {
  id: string;
  kind: AiDraftKind;
  title: string;
  contracts: { id: string; number: string }[];
  version: number;
  edited: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiDraftView extends AiDraftSummary {
  periodStart: string | null;
  periodEnd: string | null;
  guidance: string | null;
  generatedBody: string;
  body: string;
  sources: AiSource[];
  flags: {
    removedCitations?: number;
    removedLinks?: number;
    noSources?: boolean;
    /** Trechos que a pessoa precisa completar ("[preencher: ...]") no texto atual. */
    gaps?: number;
  };
  model: string | null;
  promptVersion: string;
  notice: string;
}

export const aiDraftCreateSchema = z
  .object({
    kind: z.enum([
      'comunicacao_contratada',
      'pedido_esclarecimento',
      'resumo_alteracoes',
      'relatorio_acompanhamento',
    ]),
    contractIds: z.array(z.uuid()).min(1).max(5),
    title: z.string().trim().min(3).max(200).optional(),
    periodStart: z.iso.date().optional(),
    periodEnd: z.iso.date().optional(),
    guidance: z.string().trim().max(2_000).optional(),
  })
  .strict()
  .refine((v) => v.kind === 'relatorio_acompanhamento' || v.contractIds.length === 1, {
    message: 'Esta minuta é sobre um contrato só; o relatório de acompanhamento aceita até 5.',
    path: ['contractIds'],
  })
  .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, {
    message: 'O fim do período deve ser igual ou posterior ao início.',
    path: ['periodEnd'],
  });
export type AiDraftCreate = z.infer<typeof aiDraftCreateSchema>;

export const aiDraftUpdateSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    body: z.string().max(100_000),
    /** Versão que a pessoa editou (conflito se outra pessoa salvou antes). */
    version: z.number().int().min(1),
  })
  .strict();
export type AiDraftUpdate = z.infer<typeof aiDraftUpdateSchema>;

export const aiDraftListQuerySchema = z.object({ contractId: z.uuid().optional() }).strict();
