'use server';

import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

/** Pede o PDF do relatório das alterações (gerado pelo worker, com código de verificação). */
export async function requestChangeReport(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/change-reports', {
      method: 'POST',
      body: JSON.stringify({
        kind: text(fd, 'kind'),
        contractId: orNull(fd, 'contractId'),
        periodStart: orNull(fd, 'periodStart'),
        periodEnd: orNull(fd, 'periodEnd'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect('/contratos/alteracoes/relatorios?ok=pedido');
}
