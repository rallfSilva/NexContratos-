'use server';

import type { AiConversationSummary } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ApiError } from '@/lib/api';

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
