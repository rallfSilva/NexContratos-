'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

export async function createWithholdingType(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/finance/withholding-types', {
      method: 'POST',
      body: JSON.stringify({
        code: text(fd, 'code').trim(),
        name: text(fd, 'name').trim(),
        tax: text(fd, 'tax'),
        description: orNull(fd, 'description'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/financeiro/retencoes');
  redirect('/financeiro/retencoes?ok=criado');
}

export async function toggleWithholdingType(_prev: FormState, fd: FormData): Promise<FormState> {
  const active = text(fd, 'active') === 'true';
  try {
    await api(`/v1/finance/withholding-types/${encodeURIComponent(text(fd, 'id'))}`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/financeiro/retencoes');
  redirect(`/financeiro/retencoes?ok=${active ? 'ativado' : 'desativado'}`);
}
