import type { ReportQuery } from '../reports/finance.js';

/**
 * NexMind AI (fase 12): liberação, cota e registro de cada chamada ao provedor.
 *
 * SQL de texto com parâmetros, para rodar na API (transação do órgão) e no worker (contexto do
 * órgão aberto pelo job). O órgão vem sempre do contexto da transação (`core.current_tenant_id()`),
 * nunca de parâmetro.
 */

export type AiFeature = 'assistente' | 'documentos' | 'analise' | 'minutas' | 'sugestoes';
export const AI_FEATURE_LIST: readonly AiFeature[] = [
  'assistente',
  'documentos',
  'analise',
  'minutas',
  'sugestoes',
];

/** Versão do termo de ciência que o órgão aceita antes do primeiro envio. */
export const AI_TERMS_VERSION = '2026-12-06';

export type AiBlockReason =
  | 'modulo_inativo'
  | 'nao_configurado'
  | 'termo_pendente'
  | 'funcionalidade_desligada'
  | 'bloqueado_plataforma'
  | 'sem_preco'
  | 'sem_orcamento'
  | 'orcamento_esgotado'
  | 'limite_pessoa'
  | 'limite_minuto';

export const AI_BLOCK_MESSAGES: Record<AiBlockReason, string> = {
  modulo_inativo: 'O NexMind AI não faz parte do plano deste órgão.',
  nao_configurado:
    'O serviço de IA ainda não foi configurado pela equipe NexMind. Nenhuma resposta foi gerada.',
  termo_pendente:
    'O órgão ainda não aceitou o termo de uso do NexMind AI. A administração do órgão aceita em Configurações do NexMind AI.',
  funcionalidade_desligada: 'Esta funcionalidade do NexMind AI está desligada neste órgão.',
  bloqueado_plataforma: 'O NexMind AI está suspenso para este órgão pela equipe NexMind.',
  sem_preco:
    'O modelo de IA em uso não tem preço cadastrado; sem ele não há controle de custo. A equipe NexMind precisa cadastrar.',
  sem_orcamento:
    'O órgão ainda não definiu o orçamento mensal de IA. A administração do órgão define em Configurações do NexMind AI.',
  orcamento_esgotado: 'O orçamento mensal de IA do órgão foi atingido.',
  limite_pessoa: 'Você atingiu o seu limite mensal de uso de IA.',
  limite_minuto: 'Muitos pedidos em sequência. Aguarde um minuto e tente de novo.',
};

export interface AiSettings {
  features: AiFeature[];
  monthlyBudgetBrl: number;
  perUserMonthlyBrl: number | null;
  perUserPerMinute: number;
  allowRestricted: boolean;
  conversationRetentionDays: number;
  termsVersion: string | null;
  termsAcceptedAt: string | null;
  termsAcceptedBy: string | null;
  platformBlockedAt: string | null;
  platformBlockedReason: string | null;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  features: [],
  monthlyBudgetBrl: 0,
  perUserMonthlyBrl: null,
  perUserPerMinute: 10,
  allowRestricted: false,
  conversationRetentionDays: 90,
  termsVersion: null,
  termsAcceptedAt: null,
  termsAcceptedBy: null,
  platformBlockedAt: null,
  platformBlockedReason: null,
};

const iso = (v: unknown): string | null =>
  v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);

export async function loadAiSettings(q: ReportQuery): Promise<AiSettings> {
  const rows = await q<Record<string, unknown>>(
    // O orçamento do órgão nunca passa do teto contratado do NexMind AI (fase 14).
    `select features,
       least(monthly_budget_brl,
             core.effective_limit(tenant_id, 'ai_monthly_cents') / 100.0) as monthly_budget_brl,
       per_user_monthly_brl, per_user_per_minute,
       allow_restricted, conversation_retention_days, terms_version, terms_accepted_at,
       terms_accepted_by, platform_blocked_at, platform_blocked_reason
     from core.ai_tenant_settings where tenant_id = core.current_tenant_id()`,
    [],
  );
  const r = rows[0];
  if (!r) return { ...DEFAULT_AI_SETTINGS };
  return {
    features: (r.features as AiFeature[]) ?? [],
    monthlyBudgetBrl: Number(r.monthly_budget_brl),
    perUserMonthlyBrl: r.per_user_monthly_brl === null ? null : Number(r.per_user_monthly_brl),
    perUserPerMinute: Number(r.per_user_per_minute),
    allowRestricted: r.allow_restricted === true,
    conversationRetentionDays: Number(r.conversation_retention_days),
    termsVersion: (r.terms_version as string | null) ?? null,
    termsAcceptedAt: iso(r.terms_accepted_at),
    termsAcceptedBy: (r.terms_accepted_by as string | null) ?? null,
    platformBlockedAt: iso(r.platform_blocked_at),
    platformBlockedReason: (r.platform_blocked_reason as string | null) ?? null,
  };
}

export interface AiPriceRow {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  cacheWritePerMTok: number;
  currency: string;
  /** Reais por unidade da moeda do preço (1 quando o preço já é em reais). */
  rateBrl: number;
}

/** Preço vigente hoje do modelo, convertido pelo câmbio vigente; null sem preço ou sem câmbio. */
export async function currentPrice(
  q: ReportQuery,
  provider: string,
  model: string,
): Promise<AiPriceRow | null> {
  const rows = await q<Record<string, unknown>>(
    `select p.input_per_mtok, p.output_per_mtok, p.cache_read_per_mtok, p.cache_write_per_mtok,
       p.currency,
       case when p.currency = 'BRL' then 1 else (
         select r.rate_brl from core.ai_exchange_rates r
         where r.currency = p.currency and r.valid_from <= current_date
         order by r.valid_from desc limit 1) end as rate_brl
     from core.ai_model_prices p
     where p.provider = $1 and p.model = $2 and p.valid_from <= current_date
     order by p.valid_from desc, p.created_at desc limit 1`,
    [provider, model],
  );
  const r = rows[0];
  if (!r || r.rate_brl === null || r.rate_brl === undefined) return null;
  return {
    inputPerMTok: Number(r.input_per_mtok),
    outputPerMTok: Number(r.output_per_mtok),
    cacheReadPerMTok: Number(r.cache_read_per_mtok),
    cacheWritePerMTok: Number(r.cache_write_per_mtok),
    currency: String(r.currency),
    rateBrl: Number(r.rate_brl),
  };
}

export interface AiTokenCount {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export function costBrl(usage: AiTokenCount, price: AiPriceRow): number {
  return (
    ((usage.inputTokens * price.inputPerMTok +
      usage.outputTokens * price.outputPerMTok +
      (usage.cacheReadTokens ?? 0) * price.cacheReadPerMTok +
      (usage.cacheWriteTokens ?? 0) * price.cacheWritePerMTok) /
      1_000_000) *
    price.rateBrl
  );
}

export interface AiMonthUsage {
  tenantBrl: number;
  userBrl: number;
  userLastMinute: number;
}

export async function monthUsage(q: ReportQuery, userId: string | null): Promise<AiMonthUsage> {
  const rows = await q<{ tenant_brl: string; user_brl: string; user_minute: number }>(
    `select coalesce(sum(cost_brl), 0) as tenant_brl,
       coalesce(sum(cost_brl) filter (where user_id = $1), 0) as user_brl,
       (count(*) filter (where user_id = $1 and status <> 'bloqueado'
          and created_at > now() - interval '1 minute'))::int as user_minute
     from core.ai_requests
     where tenant_id = core.current_tenant_id()
       and created_at >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'`,
    [userId],
  );
  const r = rows[0]!;
  return {
    tenantBrl: Number(r.tenant_brl),
    userBrl: Number(r.user_brl),
    userLastMinute: Number(r.user_minute),
  };
}

export interface AiCheckInput {
  feature: AiFeature;
  /** Pessoa que pede; null para trabalho do worker (sem limite por pessoa). */
  userId: string | null;
  /** Provedor e modelo que serão usados; null quando o provedor não está configurado. */
  provider: string | null;
  model: string | null;
  /** Estimativa da chamada, reservada contra o orçamento. */
  estimate: AiTokenCount;
}

export type AiCheck =
  | { ok: true; price: AiPriceRow; settings: AiSettings }
  | { ok: false; reason: AiBlockReason; message: string };

const blocked = (reason: AiBlockReason): AiCheck => ({
  ok: false,
  reason,
  message: AI_BLOCK_MESSAGES[reason],
});

/**
 * Confere, nesta ordem: módulo no plano, provedor configurado, bloqueio da plataforma, termo,
 * funcionalidade ligada, preço cadastrado, limite por minuto, orçamento do órgão e da pessoa
 * (com a estimativa da chamada reservada).
 */
export async function checkAiAccess(q: ReportQuery, input: AiCheckInput): Promise<AiCheck> {
  const [mod] = await q<{ ok: boolean }>(`select core.module_enabled('contracts.ai') as ok`, []);
  if (!mod?.ok) return blocked('modulo_inativo');
  if (!input.provider || !input.model) return blocked('nao_configurado');
  const settings = await loadAiSettings(q);
  if (settings.platformBlockedAt) return blocked('bloqueado_plataforma');
  if (settings.termsVersion !== AI_TERMS_VERSION) return blocked('termo_pendente');
  if (!settings.features.includes(input.feature)) return blocked('funcionalidade_desligada');
  if (settings.monthlyBudgetBrl <= 0) return blocked('sem_orcamento');
  const price = await currentPrice(q, input.provider, input.model);
  if (!price) return blocked('sem_preco');
  const usage = await monthUsage(q, input.userId);
  if (input.userId && usage.userLastMinute >= settings.perUserPerMinute) {
    return blocked('limite_minuto');
  }
  const estimate = costBrl(input.estimate, price);
  if (usage.tenantBrl + estimate > settings.monthlyBudgetBrl) return blocked('orcamento_esgotado');
  if (
    input.userId &&
    settings.perUserMonthlyBrl !== null &&
    usage.userBrl + estimate > settings.perUserMonthlyBrl
  ) {
    return blocked('limite_pessoa');
  }
  return { ok: true, price, settings };
}

export interface AiRequestRecord {
  userId: string | null;
  feature: AiFeature;
  operation: string;
  provider: string | null;
  model: string | null;
  usage?: AiTokenCount;
  costBrl?: number;
  priceMissing?: boolean;
  durationMs?: number;
  status: 'ok' | 'erro' | 'bloqueado';
  errorKind?: string | null;
  error?: string | null;
  /** Ids usados: `{ contracts: [...], documents: [...], chunks: [...] }`. */
  sources?: Record<string, string[]>;
}

/** Grava a chamada (ou o bloqueio). Nunca recebe o texto da pergunta nem da resposta. */
export async function recordAiRequest(q: ReportQuery, r: AiRequestRecord): Promise<string> {
  const rows = await q<{ id: string }>(
    `insert into core.ai_requests (tenant_id, user_id, feature, operation, provider, model,
       input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_brl,
       price_missing, duration_ms, status, error_kind, error, sources)
     values (core.current_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
       $14, $15, $16::jsonb)
     returning id`,
    [
      r.userId,
      r.feature,
      r.operation,
      r.provider,
      r.model,
      r.usage?.inputTokens ?? 0,
      r.usage?.outputTokens ?? 0,
      r.usage?.cacheReadTokens ?? 0,
      r.usage?.cacheWriteTokens ?? 0,
      (r.costBrl ?? 0).toFixed(6),
      r.priceMissing ?? false,
      r.durationMs ?? null,
      r.status,
      r.errorKind ?? null,
      r.error ? r.error.slice(0, 500) : null,
      JSON.stringify(r.sources ?? {}),
    ],
  );
  return rows[0]!.id;
}
