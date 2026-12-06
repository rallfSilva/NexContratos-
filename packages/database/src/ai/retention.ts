import type { ReportQuery } from '../reports/finance.js';

/**
 * Apaga as conversas do assistente do órgão (no contexto) cuja última mensagem passou da
 * retenção configurada (padrão 90 dias; zero apaga na próxima rodada). As mensagens saem em
 * cascata. O registro de uso (`core.ai_requests`) fica: não tem conteúdo.
 */
export async function purgeAiConversations(q: ReportQuery): Promise<number> {
  const rows = await q<{ n: number }>(
    `with s as (
       select coalesce((select conversation_retention_days from core.ai_tenant_settings
         where tenant_id = core.current_tenant_id()), 90) as days
     ), gone as (
       delete from contracts.ai_conversations c
       where c.last_message_at < now() - make_interval(days => (select days from s))
       returning 1
     )
     select count(*)::int as n from gone`,
    [],
  );
  return rows[0]?.n ?? 0;
}
