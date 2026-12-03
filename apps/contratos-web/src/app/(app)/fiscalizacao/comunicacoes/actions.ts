'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { fromLocalInput } from '@/lib/inspection-ui';

const enc = encodeURIComponent;

const go = (id: string, ok: string): never => {
  revalidatePath(`/fiscalizacao/comunicacoes/${id}`);
  revalidatePath('/fiscalizacao');
  redirect(`/fiscalizacao/comunicacoes/${id}?ok=${ok}`);
};

function fields(fd: FormData) {
  const days = Number.parseInt(text(fd, 'responseDays'), 10);
  return {
    kind: text(fd, 'kind'),
    recipientName: text(fd, 'recipientName'),
    recipientEmail: orNull(fd, 'recipientEmail'),
    subject: text(fd, 'subject'),
    body: text(fd, 'body'),
    responseDays: Number.isFinite(days) ? days : null,
  };
}

export async function createCommunication(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>(
      `/v1/contracts/${enc(text(fd, 'contractId'))}/communications`,
      {
        method: 'POST',
        body: JSON.stringify({ ...fields(fd), occurrenceId: orNull(fd, 'occurrenceId') }),
      },
    ));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/fiscalizacao/comunicacoes');
  return go(id, 'criada');
}

export async function updateCommunication(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/communications/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(fields(fd)),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, 'salva');
}

/** Enviar para aprovação, retirar, aprovar, devolver, registrar envio, recebimento, resposta ou cancelar. */
export async function communicationStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op');
  let path: string;
  let body: Record<string, unknown> = {};
  const when = (k: string) => fromLocalInput(text(fd, k));
  switch (op) {
    case 'submit':
    case 'withdraw':
      path = op;
      break;
    case 'approve':
      path = 'decision';
      body = { decision: 'aprovar', reason: orNull(fd, 'reason') };
      break;
    case 'return':
      path = 'decision';
      body = { decision: 'devolver', reason: text(fd, 'reason') };
      break;
    case 'send':
      path = 'send';
      body = {
        channel: text(fd, 'channel'),
        reference: orNull(fd, 'reference'),
        ...(text(fd, 'sentAt') ? { sentAt: when('sentAt') } : {}),
      };
      break;
    case 'receipt':
      path = 'receipt';
      body = { receivedAt: when('receivedAt') };
      break;
    case 'response':
      path = 'response';
      body = {
        responseText: text(fd, 'responseText'),
        responseReceivedAt: when('responseReceivedAt'),
      };
      break;
    case 'cancel':
      path = 'cancel';
      body = { reason: text(fd, 'reason') };
      break;
    default:
      return { message: 'Operação desconhecida.' };
  }
  try {
    await api(`/v1/communications/${enc(id)}/${path}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, op);
}
