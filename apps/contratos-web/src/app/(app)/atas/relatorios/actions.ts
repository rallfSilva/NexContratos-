'use server';

import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

/** Pede o PDF do relatório das atas (gerado pelo worker, com código de verificação). */
export async function requestRegistrationReport(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  try {
    await api('/v1/price-registration-reports', {
      method: 'POST',
      body: JSON.stringify({
        kind: text(fd, 'kind'),
        priceRegistrationId: orNull(fd, 'priceRegistrationId'),
        status: orNull(fd, 'status'),
        periodStart: orNull(fd, 'periodStart'),
        periodEnd: orNull(fd, 'periodEnd'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect('/atas/relatorios?ok=pedido');
}
