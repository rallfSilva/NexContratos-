'use server';

import type {
  AiAnalysisView,
  AiConversationSummary,
  AiDraftView,
  ReportIssuance,
} from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const BASE = '/inteligencia/nexmind-ai';
const CONTEXTS = ['contrato', 'ata', 'fornecedor', 'documento'];

/** Abre uma conversa (com o registro da tela como contexto, se houver) e vai para ela. */
export async function startConversation(fd: FormData): Promise<void> {
  const type = String(fd.get('contextType') ?? '');
  const id = String(fd.get('contextId') ?? '');
  const body =
    CONTEXTS.includes(type) && /^[0-9a-f-]{36}$/i.test(id)
      ? { contextType: type, contextId: id }
      : {};
  let created: AiConversationSummary;
  try {
    created = await api<AiConversationSummary>('/v1/ai/conversations', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    const message =
      error instanceof ApiError
        ? (error.problem.detail ?? error.problem.title ?? 'Não foi possível abrir a conversa.')
        : 'Não foi possível abrir a conversa.';
    redirect(`${BASE}?erro=${encodeURIComponent(message)}`);
  }
  redirect(`${BASE}/${created.id}`);
}

export async function deleteConversation(fd: FormData): Promise<void> {
  const id = String(fd.get('id') ?? '');
  if (/^[0-9a-f-]{36}$/i.test(id)) {
    await api(`/v1/ai/conversations/${id}`, { method: 'DELETE' });
  }
  revalidatePath(BASE);
  redirect(`${BASE}?ok=apagada`);
}

export async function sendFeedback(
  conversationId: string,
  messageId: string,
  feedback: 'ajudou' | 'nao_ajudou',
  reason?: string,
): Promise<boolean> {
  try {
    await api(`/v1/ai/conversations/${conversationId}/messages/${messageId}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ feedback, ...(reason ? { reason } : {}) }),
    });
    return true;
  } catch {
    return false;
  }
}

const ANALYSIS_KINDS = ['resumo', 'clausulas', 'comparacao', 'extracao'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pede uma análise ao NexMind AI e abre o resultado (o erro aparece no próprio botão). */
export async function runAnalysis(_p: FormState, fd: FormData): Promise<FormState> {
  const kind = String(fd.get('kind') ?? '');
  const entityType = String(fd.get('entityType') ?? '');
  const entityId = String(fd.get('entityId') ?? '');
  const other = String(fd.get('otherDocumentId') ?? '');
  if (
    !ANALYSIS_KINDS.includes(kind) ||
    !['contrato', 'documento'].includes(entityType) ||
    !UUID.test(entityId)
  ) {
    return { message: 'Pedido inválido.' };
  }
  let created: AiAnalysisView;
  try {
    created = await api<AiAnalysisView>('/v1/ai/analyses', {
      method: 'POST',
      body: JSON.stringify({
        kind,
        entityType,
        entityId,
        ...(UUID.test(other) ? { otherDocumentId: other } : {}),
        ...(fd.get('redo') === '1' ? { redo: true } : {}),
      }),
    });
  } catch (error) {
    return stateFromError(error, {});
  }
  if (kind === 'extracao') revalidatePath(`/documentos/${entityId}`);
  redirect(`${BASE}/analises/${created.id}`);
}

const DRAFT_KINDS = [
  'comunicacao_contratada',
  'pedido_esclarecimento',
  'resumo_alteracoes',
  'relatorio_acompanhamento',
];

/** Pede a minuta ao NexMind AI e abre para revisão. */
export async function createDraft(_p: FormState, fd: FormData): Promise<FormState> {
  const values = formValues(fd);
  const kind = String(fd.get('kind') ?? '');
  const contractIds = fd
    .getAll('contractIds')
    .map(String)
    .filter((id) => UUID.test(id));
  if (!DRAFT_KINDS.includes(kind)) return { message: 'Escolha o tipo de minuta.', values };
  if (contractIds.length === 0) return { message: 'Escolha o contrato.', values };
  const opt = (k: string) => {
    const v = String(fd.get(k) ?? '').trim();
    return v ? { [k]: v } : {};
  };
  let created: AiDraftView;
  try {
    created = await api<AiDraftView>('/v1/ai/drafts', {
      method: 'POST',
      body: JSON.stringify({
        kind,
        contractIds,
        ...opt('title'),
        ...opt('periodStart'),
        ...opt('periodEnd'),
        ...opt('guidance'),
      }),
    });
  } catch (error) {
    return stateFromError(error, values);
  }
  redirect(`${BASE}/minutas/${created.id}`);
}

/** Grava a revisão da pessoa (nova versão). */
export async function saveDraft(_p: FormState, fd: FormData): Promise<FormState> {
  const values = formValues(fd);
  const id = String(fd.get('id') ?? '');
  if (!UUID.test(id)) return { message: 'Pedido inválido.' };
  try {
    await api<AiDraftView>(`/v1/ai/drafts/${id}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: String(fd.get('title') ?? ''),
        body: String(fd.get('body') ?? ''),
        version: Number(fd.get('version') ?? 0),
      }),
    });
  } catch (error) {
    return stateFromError(error, values);
  }
  revalidatePath(`${BASE}/minutas/${id}`);
  redirect(`${BASE}/minutas/${id}?ok=salva`);
}

/** Exporta a versão salva em PDF pela central de relatórios. */
export async function exportDraft(_p: FormState, fd: FormData): Promise<FormState> {
  const id = String(fd.get('id') ?? '');
  if (!UUID.test(id)) return { message: 'Pedido inválido.' };
  let issued: ReportIssuance;
  try {
    issued = await api<ReportIssuance>(`/v1/ai/drafts/${id}/export`, { method: 'POST' });
  } catch (error) {
    return stateFromError(error, {});
  }
  redirect(`/inteligencia/relatorios/emissoes/${issued.id}?ok=pedido`);
}
