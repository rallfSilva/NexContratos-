'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const int = (fd: FormData, k: string) => {
  const n = Number(text(fd, k));
  return Number.isInteger(n) ? n : -1;
};

export async function saveFinanceSettings(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/finance/settings', {
      method: 'PUT',
      body: JSON.stringify({
        settings: {
          invoiceReviewDays: int(fd, 'invoiceReviewDays'),
          invoiceAttestDays: int(fd, 'invoiceAttestDays'),
          paymentDays: int(fd, 'paymentDays'),
          commitmentLowBalancePct: int(fd, 'commitmentLowBalancePct'),
          glosaAnalysisDays: int(fd, 'glosaAnalysisDays'),
          queueBasis: text(fd, 'queueBasis'),
        },
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    const s = stateFromError(error, formValues(fd));
    // A API aponta settings.campo; cada campo do formulário tem o próprio nome.
    s.fieldErrors = Object.fromEntries(
      Object.entries(s.fieldErrors ?? {}).map(([k, v]) => [k === 'settings' ? '_settings' : k, v]),
    );
    if (s.fieldErrors._settings) s.message = s.fieldErrors._settings;
    return s;
  }
  revalidatePath('/financeiro/configuracoes');
  redirect('/financeiro/configuracoes?ok=salvo');
}
