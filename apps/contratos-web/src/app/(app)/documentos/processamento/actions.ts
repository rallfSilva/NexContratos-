'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

/** Enfileira um lote dos documentos ainda sem processamento. */
export async function processPending(_p: FormState, fd: FormData): Promise<FormState> {
  let r: { queued: number; remaining: number };
  try {
    r = await api<{ queued: number; remaining: number }>('/v1/documents/process-pending', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/documentos/processamento');
  redirect(`/documentos/processamento?enfileirados=${r.queued}&restantes=${r.remaining}`);
}
