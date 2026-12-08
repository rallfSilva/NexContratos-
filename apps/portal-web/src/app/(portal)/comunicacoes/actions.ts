'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, multipart, stateFromError } from '@/lib/form';

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

export async function acknowledge(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  if (!isUuid(id)) return { message: 'Comunicação inválida.' };
  try {
    await api(`/v1/portal/communications/${id}/acknowledge`, { method: 'POST' });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/comunicacoes/${id}`);
  redirect(`/comunicacoes/${id}?ok=ciencia`);
}

export async function respond(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  if (!isUuid(id)) return { message: 'Comunicação inválida.' };
  try {
    await api(`/v1/portal/communications/${id}/response`, {
      method: 'POST',
      body: multipart(fd, { responseText: text(fd, 'responseText') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/comunicacoes/${id}`);
  redirect(`/comunicacoes/${id}?ok=resposta`);
}

export async function manifest(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  if (!isUuid(contractId)) return { message: 'Contrato inválido.' };
  const occurrenceId = text(fd, 'occurrenceId');
  let id: string;
  try {
    const res = await api<{ id: string }>(`/v1/portal/contracts/${contractId}/manifestations`, {
      method: 'POST',
      body: multipart(fd, {
        subject: text(fd, 'subject'),
        body: text(fd, 'body'),
        occurrenceId: occurrenceId || null,
      }),
    });
    id = res.id;
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/comunicacoes/${id}?ok=manifestacao`);
}
