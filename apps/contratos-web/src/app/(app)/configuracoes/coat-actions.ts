'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

export async function uploadCoatOfArms(_prev: FormState, fd: FormData): Promise<FormState> {
  const file = fd.get('arquivo');
  if (!(file instanceof File) || file.size === 0) {
    return { message: 'Escolha a imagem do brasão.', fieldErrors: { arquivo: 'anexe a imagem' } };
  }
  const multipart = new FormData();
  multipart.set('reason', text(fd, 'reason'));
  multipart.set('arquivo', file, file.name);
  try {
    await api('/v1/organization/coat-of-arms', { method: 'PUT', body: multipart });
  } catch (error) {
    const values = formValues(fd);
    delete values.arquivo;
    return stateFromError(error, values);
  }
  revalidatePath('/configuracoes');
  redirect('/configuracoes?brasao=enviado');
}

export async function removeCoatOfArms(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/organization/coat-of-arms', {
      method: 'DELETE',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/configuracoes');
  redirect('/configuracoes?brasao=removido');
}
