'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const enc = encodeURIComponent;

const go = (id: string, ok: string): never => {
  revalidatePath(`/fiscalizacao/ocorrencias/${id}`);
  revalidatePath('/fiscalizacao');
  redirect(`/fiscalizacao/ocorrencias/${id}?ok=${ok}`);
};

export async function createOccurrence(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>(
      `/v1/contracts/${enc(text(fd, 'contractId'))}/occurrences`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
        body: JSON.stringify({
          type: text(fd, 'type'),
          category: text(fd, 'category'),
          severity: text(fd, 'severity'),
          description: text(fd, 'description'),
          identifiedOn: text(fd, 'identifiedOn'),
          location: orNull(fd, 'location'),
          recommendedActions: orNull(fd, 'recommendedActions'),
          handlerMembershipId: orNull(fd, 'handlerMembershipId'),
          dueOn: orNull(fd, 'dueOn'),
          contractItemId: orNull(fd, 'contractItemId'),
          inspectionId: orNull(fd, 'inspectionId'),
          checklistItemId: orNull(fd, 'checklistItemId'),
          correctsId: orNull(fd, 'correctsId'),
        }),
      },
    ));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/fiscalizacao/ocorrencias');
  return go(id, 'registrada');
}

/** Gravidade, responsável, prazo e demais campos editáveis (mudar a gravidade pede motivo). */
export async function updateOccurrence(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const body: Record<string, unknown> = {
    category: text(fd, 'category'),
    severity: text(fd, 'severity'),
    location: orNull(fd, 'location'),
    recommendedActions: orNull(fd, 'recommendedActions'),
    handlerMembershipId: orNull(fd, 'handlerMembershipId'),
    dueOn: orNull(fd, 'dueOn'),
  };
  if (text(fd, 'reason').trim()) body.reason = text(fd, 'reason');
  try {
    await api(`/v1/occurrences/${enc(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, 'salva');
}

/** Andamento (fiscal) ou encerrar, cancelar e reabrir (gestor). */
export async function occurrenceStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op');
  try {
    if (op === 'status') {
      await api(`/v1/occurrences/${enc(id)}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: text(fd, 'status'), reason: orNull(fd, 'reason') }),
      });
    } else if (op === 'close' || op === 'cancel' || op === 'reopen') {
      await api(`/v1/occurrences/${enc(id)}/${op}`, {
        method: 'POST',
        body: JSON.stringify({ reason: text(fd, 'reason') }),
      });
    } else {
      return { message: 'Operação desconhecida.' };
    }
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, op === 'status' ? 'andamento' : op);
}
