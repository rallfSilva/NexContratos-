'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

/** Assume ou libera a pendência (trava contra dois usuários ao mesmo tempo). */
export async function claimTask(_p: FormState, fd: FormData): Promise<FormState> {
  const source = text(fd, 'source');
  const id = text(fd, 'id');
  const op = text(fd, 'op') === 'release' ? 'release' : 'claim';
  const path =
    source === 'fluxo'
      ? `/v1/workflow-tasks/${encodeURIComponent(id)}/${op}`
      : `/v1/my-tasks/${encodeURIComponent(source)}/${encodeURIComponent(id)}/${op}`;
  try {
    await api(path, { method: 'POST', body: JSON.stringify({}) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/minhas-tarefas');
  redirect(`/minhas-tarefas?${new URLSearchParams({ grupo: text(fd, 'grupo'), ok: op })}`);
}
