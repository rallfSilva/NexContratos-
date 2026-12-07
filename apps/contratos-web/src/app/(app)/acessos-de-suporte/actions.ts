'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const OK = { approve: 'aprovado', deny: 'recusado', revoke: 'revogado' } as const;

/** Aprovar, recusar ou revogar um acesso de suporte; o motivo digitado vira a resposta à NexMind. */
export async function decideSupportAccess(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = String(fd.get('id') ?? '');
  const action = String(fd.get('action') ?? '') as keyof typeof OK;
  if (!(action in OK)) return { message: 'Ação inválida.' };
  const note = String(fd.get('reason') ?? '').trim();
  try {
    await api(`/v1/support-access/${encodeURIComponent(id)}/${action}`, {
      method: 'POST',
      body: JSON.stringify(action === 'revoke' ? {} : note ? { note } : {}),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/acessos-de-suporte');
  redirect(`/acessos-de-suporte?ok=${OK[action]}`);
}
