'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const enc = encodeURIComponent;

const go = (id: string, ok: string): never => {
  revalidatePath(`/fiscalizacao/providencias/${id}`);
  revalidatePath('/fiscalizacao');
  redirect(`/fiscalizacao/providencias/${id}?ok=${ok}`);
};

const responsible = (fd: FormData) => {
  const m = orNull(fd, 'responsibleMembershipId');
  return m
    ? { responsibleMembershipId: m, responsibleName: null }
    : { responsibleMembershipId: null, responsibleName: orNull(fd, 'responsibleName') };
};

/** Providência de uma ocorrência ou de uma inspeção (`origin` = occurrences | inspections). */
export async function createAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const origin = text(fd, 'origin') === 'inspections' ? 'inspections' : 'occurrences';
  let id: string;
  try {
    ({ id } = await api<{ id: string }>(
      `/v1/${origin}/${enc(text(fd, 'originId'))}/corrective-actions`,
      {
        method: 'POST',
        body: JSON.stringify({
          description: text(fd, 'description'),
          requiredAction: text(fd, 'requiredAction'),
          dueOn: text(fd, 'dueOn'),
          priority: text(fd, 'priority') || 'media',
          ...responsible(fd),
        }),
      },
    ));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(
    `/fiscalizacao/${origin === 'occurrences' ? 'ocorrencias' : 'inspecoes'}/${text(fd, 'originId')}`,
  );
  return go(id, 'criada');
}

/** Prazo, prioridade e responsável (prorrogar pede motivo). */
export async function updateAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const body: Record<string, unknown> = {
    requiredAction: text(fd, 'requiredAction'),
    dueOn: text(fd, 'dueOn'),
    priority: text(fd, 'priority'),
    ...responsible(fd),
  };
  if (text(fd, 'reason').trim()) body.reason = text(fd, 'reason');
  try {
    await api(`/v1/corrective-actions/${enc(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, 'salva');
}

export async function actionStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op');
  if (!['start', 'complete', 'cancel', 'reopen'].includes(op))
    return { message: 'Operação desconhecida.' };
  const body =
    op === 'start'
      ? {}
      : op === 'complete'
        ? { completedOn: text(fd, 'completedOn'), reason: text(fd, 'reason') }
        : { reason: text(fd, 'reason') };
  try {
    await api(`/v1/corrective-actions/${enc(id)}/${op}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, op);
}
