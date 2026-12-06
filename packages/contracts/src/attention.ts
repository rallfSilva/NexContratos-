import { z } from 'zod';
import type { AiSource } from './ai.js';
import { type Page, pageQuery } from './common.js';

/**
 * Pontos de atenção (fase 12, entrega 5, módulo `contracts.risks`): gerados pelas regras de
 * alerta e pelas projeções na rotina diária, ou aceitos a partir de sugestão da IA.
 */

export const ATTENTION_ORIGIN_LABELS = {
  regra: 'Regra',
  projecao: 'Projeção',
  ia: 'Sugestão da IA',
} as const;
export type AttentionOrigin = keyof typeof ATTENTION_ORIGIN_LABELS;

export const ATTENTION_CATEGORY_LABELS = {
  prazo: 'Prazo',
  financeiro: 'Financeiro',
  execucao: 'Execução',
  documental: 'Documental',
  governanca: 'Governança',
} as const;
export type AttentionCategory = keyof typeof ATTENTION_CATEGORY_LABELS;

export const ATTENTION_LEVEL_LABELS = {
  informativo: 'Informativo',
  baixo: 'Baixo',
  moderado: 'Moderado',
  alto: 'Alto',
  critico: 'Crítico',
} as const;
export type AttentionLevel = keyof typeof ATTENTION_LEVEL_LABELS;

export const ATTENTION_STATUS_LABELS = {
  aberto: 'Aberto',
  em_tratamento: 'Em tratamento',
  resolvido: 'Resolvido',
  descartado: 'Descartado',
  encerrado_automaticamente: 'Encerrado automaticamente',
} as const;
export type AttentionStatus = keyof typeof ATTENTION_STATUS_LABELS;

export const ATTENTION_EVENT_LABELS = {
  aberto: 'Aberto',
  atualizado: 'Atualizado',
  assumido: 'Assumido',
  responsavel: 'Responsável definido',
  prazo: 'Prazo definido',
  comentario: 'Comentário',
  resolvido: 'Resolvido',
  descartado: 'Descartado',
  reaberto: 'Reaberto',
  encerrado_automaticamente: 'Encerrado automaticamente',
} as const;
export type AttentionEventKind = keyof typeof ATTENTION_EVENT_LABELS;

/** Regras e projeções da rotina diária (nome exibido). */
export const ATTENTION_RULE_LABELS: Record<string, string> = {
  contrato_vencimento: 'Vigência próxima do fim',
  contrato_vigencia_encerrada: 'Vigência encerrada sem registro',
  certidao_fornecedor: 'Certidão de fornecedor',
  providencia_vencida: 'Providência vencida',
  nota_parada: 'Nota fiscal parada',
  empenho_saldo_baixo: 'Empenho com saldo baixo',
  pagamento_vencido: 'Pagamento vencido',
  limite_vigencia: 'Limite legal de vigência',
  projecao_esgotamento_saldo: 'Esgotamento do saldo (projeção)',
  concentracao_vencimentos: 'Concentração de vencimentos (projeção)',
  ia_sugestao: 'Sugestão da IA aceita',
};

export interface AttentionPointSummary {
  id: string;
  origin: AttentionOrigin;
  ruleCode: string;
  category: AttentionCategory;
  level: AttentionLevel;
  status: AttentionStatus;
  title: string;
  contract: { id: string; number: string } | null;
  supplier: { id: string; name: string } | null;
  responsible: { id: string; name: string } | null;
  dueOn: string | null;
  openedAt: string;
  closedAt: string | null;
  /** Link interno do assunto (montado pelo servidor). */
  href: string | null;
}

export interface AttentionPointEvent {
  id: string;
  kind: AttentionEventKind;
  note: string | null;
  by: string | null;
  createdAt: string;
}

export interface AttentionPointDetail extends AttentionPointSummary {
  criterion: string;
  evidence: Record<string, unknown>;
  suggestion: string | null;
  confidence: 'alta' | 'media' | 'baixa' | null;
  sources: AiSource[];
  analysisId: string | null;
  events: AttentionPointEvent[];
  can: { manage: boolean };
}

export const attentionListQuerySchema = pageQuery(['openedAt', 'level'], 'openedAt').extend({
  status: z
    .enum([
      'abertos',
      'aberto',
      'em_tratamento',
      'resolvido',
      'descartado',
      'encerrado_automaticamente',
      'todos',
    ])
    .default('abertos'),
  category: z.enum(['prazo', 'financeiro', 'execucao', 'documental', 'governanca']).optional(),
  level: z.enum(['informativo', 'baixo', 'moderado', 'alto', 'critico']).optional(),
  origin: z.enum(['regra', 'projecao', 'ia']).optional(),
  contractId: z.uuid().optional(),
  supplierId: z.uuid().optional(),
  unitId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  mine: z.enum(['1']).optional(),
});
export type AttentionListQuery = z.infer<typeof attentionListQuerySchema>;
export type AttentionPage = Page<AttentionPointSummary>;

export const attentionActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('assumir'), note: z.string().trim().max(1_000).optional() }),
  z.object({
    action: z.literal('responsavel'),
    membershipId: z.uuid(),
    note: z.string().trim().max(1_000).optional(),
  }),
  z.object({
    action: z.literal('prazo'),
    dueOn: z.iso.date().nullable(),
    note: z.string().trim().max(1_000).optional(),
  }),
  z.object({ action: z.literal('comentar'), note: z.string().trim().min(2).max(2_000) }),
  z.object({
    action: z.literal('resolver'),
    note: z
      .string()
      .trim()
      .min(10, 'descreva o que foi feito (mínimo de 10 caracteres)')
      .max(2_000),
  }),
  z.object({
    action: z.literal('descartar'),
    note: z.string().trim().min(10, 'justifique o descarte (mínimo de 10 caracteres)').max(2_000),
  }),
]);
export type AttentionAction = z.infer<typeof attentionActionSchema>;

/** Aceite de um ponto sugerido pela IA (análise `pontos_atencao`). */
export const attentionAcceptSchema = z
  .object({ analysisId: z.uuid(), index: z.number().int().min(0).max(50) })
  .strict();

export const attentionDashboardQuerySchema = z.object({
  category: z.enum(['prazo', 'financeiro', 'execucao', 'documental', 'governanca']).optional(),
  contractId: z.uuid().optional(),
  supplierId: z.uuid().optional(),
  unitId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export type AttentionDashboardQuery = z.infer<typeof attentionDashboardQuerySchema>;

export interface AttentionDashboard {
  open: number;
  byCategory: { category: AttentionCategory; open: number }[];
  byLevel: { level: AttentionLevel; open: number }[];
  byStatus: { status: AttentionStatus; total: number }[];
  /** Abertos e encerrados por mês (últimos 12 meses). */
  evolution: { month: string; opened: number; closed: number }[];
  topContracts: { id: string; number: string; open: number }[];
  /** Média em dias entre abrir e resolver; nulo sem histórico suficiente. */
  averageTreatmentDays: number | null;
  /** Pontos resolvidos considerados na média. */
  treatedCount: number;
}
