'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const int = (fd: FormData, k: string) => {
  const v = text(fd, k).trim();
  return v ? Number(v) : null;
};

/** Cadastra categoria com a temporalidade (anos nas fases corrente e intermediária). */
export async function createCategory(_p: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/document-categories', {
      method: 'POST',
      body: JSON.stringify({
        code: text(fd, 'code'),
        name: text(fd, 'name'),
        description: orNull(fd, 'description'),
        classificationCode: orNull(fd, 'classificationCode'),
        currentRetentionYears: int(fd, 'currentRetentionYears'),
        intermediateRetentionYears: int(fd, 'intermediateRetentionYears'),
        finalDestination: orNull(fd, 'finalDestination'),
        retentionBasis: orNull(fd, 'retentionBasis'),
        expiryAlertDays: int(fd, 'expiryAlertDays'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/documentos/categorias');
  redirect('/documentos/categorias?ok=criada');
}

export async function toggleCategory(_p: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/document-categories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: text(fd, 'active') === 'true', reason: orNull(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/documentos/categorias');
  redirect('/documentos/categorias?ok=alterada');
}
