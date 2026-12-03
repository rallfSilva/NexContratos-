'use server';

import type { FinanceReportSummary } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

/** Pede o PDF; o worker gera em segundo plano e a lista acompanha a situação. */
export async function requestFinanceReport(_prev: FormState, fd: FormData): Promise<FormState> {
  const year = text(fd, 'year').trim();
  try {
    await api<FinanceReportSummary>('/v1/finance/reports', {
      method: 'POST',
      body: JSON.stringify({
        kind: text(fd, 'kind'),
        contractId: orNull(fd, 'contractId'),
        year: year ? Number(year) : null,
        periodStart: orNull(fd, 'periodStart'),
        periodEnd: orNull(fd, 'periodEnd'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/financeiro/relatorios');
  redirect('/financeiro/relatorios?ok=pedido');
}
