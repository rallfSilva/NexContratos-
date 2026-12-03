'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

/** Pede a emissão do PDF; a tela do relatório acompanha até ficar pronto. */
export async function requestReport(_prev: FormState, fd: FormData): Promise<FormState> {
  const opt = (k: string) => orNull(fd, k) ?? undefined;
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/inspection-reports', {
      method: 'POST',
      body: JSON.stringify({
        kind: text(fd, 'kind'),
        contractId: opt('contractId'),
        inspectionId: opt('inspectionId'),
        occurrenceId: opt('occurrenceId'),
        periodStart: opt('periodStart'),
        periodEnd: opt('periodEnd'),
        onlyNonConformities: fd.get('onlyNonConformities') === 'on' || undefined,
      }),
    }));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/fiscalizacao/relatorios');
  redirect(`/fiscalizacao/relatorios/${id}`);
}
