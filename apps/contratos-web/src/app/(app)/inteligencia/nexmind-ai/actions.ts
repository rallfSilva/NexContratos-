'use server';

import type { AiAnalysisView, AiConversationSummary } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { type FormState, stateFromError } from '@/lib/form-state';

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
