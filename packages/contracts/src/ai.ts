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
