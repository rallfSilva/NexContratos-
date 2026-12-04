'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { toDecimal } from '@/lib/finance-ui';

const enc = encodeURIComponent;
const dec = (v: string) => (v.trim() ? toDecimal(v.trim()) : null);

/** Corpo do cálculo de reajuste a partir dos campos do formulário (os mesmos da simulação). */
function adjustmentBody(fd: FormData) {
  const method = text(fd, 'method') || 'indice';
  return {
    method,
    indexId: method === 'indice' ? orNull(fd, 'indexId') : null,
    baseDate: orNull(fd, 'baseDate'),
    periodStartMonth: text(fd, 'periodStartMonth'),
    periodEndMonth: text(fd, 'periodEndMonth'),
    effectsOn: text(fd, 'effectsOn'),
    manualPercentage: method === 'manual' ? dec(text(fd, 'manualPercentage')) : null,
    baseAmount: dec(text(fd, 'baseAmount')),
    justification: orNull(fd, 'justification'),
  };
}

/** Grava o cálculo do reajuste (memória de cálculo) no pedido. */
export async function saveAdjustment(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/contract-changes/${enc(id)}/price-adjustment`, {
      method: 'PUT',
      body: JSON.stringify(adjustmentBody(fd)),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/alteracoes/${id}`);
  redirect(`/contratos/alteracoes/${id}/calculo?ok=salvo`);
}

/** Grava o cálculo da repactuação ou do reequilíbrio pelas planilhas de custo. */
export async function saveRepactuation(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/contract-changes/${enc(id)}/repactuation`, {
      method: 'PUT',
      body: JSON.stringify({
        effectsOn: text(fd, 'effectsOn'),
        justification: orNull(fd, 'justification'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/alteracoes/${id}`);
  redirect(`/contratos/alteracoes/${id}/calculo?ok=salvo`);
}
