'use server';

import type { AttentionPointDetail } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { formValues, type FormState, stateFromError } from '@/lib/form-state';
import { orNull, text } from '@/lib/form-data';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = ['assumir', 'prazo', 'comentar', 'resolver', 'descartar'];

/** Tratamento do ponto de atenção (assumir, prazo, comentário, resolver, descartar). */
export async function attentionAction(_p: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const action = text(fd, 'action');
  if (!UUID.test(id) || !ACTIONS.includes(action)) return { message: 'Pedido inválido.' };
  const note = orNull(fd, 'note');
  const body =
    action === 'prazo'
      ? { action, dueOn: orNull(fd, 'dueOn'), ...(note ? { note } : {}) }
      : { action, ...(note ? { note } : {}) };
  try {
    await api(`/v1/attention-points/${id}/actions`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/riscos/${id}`);
  redirect(`/riscos/${id}?ok=${action}`);
}

/** Aceita uma sugestão da IA como ponto de atenção. */
export async function acceptSuggestion(_p: FormState, fd: FormData): Promise<FormState> {
  const analysisId = text(fd, 'analysisId');
  const index = Number.parseInt(text(fd, 'index'), 10);
  if (!UUID.test(analysisId) || !Number.isInteger(index)) return { message: 'Pedido inválido.' };
  let created: AttentionPointDetail;
  try {
    created = await api<AttentionPointDetail>('/v1/attention-points/accept', {
      method: 'POST',
      body: JSON.stringify({ analysisId, index }),
    });
  } catch (error) {
    return stateFromError(error, {});
  }
  redirect(`/riscos/${created.id}?ok=aceito`);
}
