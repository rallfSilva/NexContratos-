'use server';

import { randomUUID } from 'node:crypto';
import type { FinanceWriteResult } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { toDecimal, withWarnings } from '@/lib/finance-ui';

const enc = encodeURIComponent;

const go = (id: string, ok: string, warnings?: string[]): never => {
  revalidatePath(`/financeiro/glosas/${id}`);
  revalidatePath('/financeiro/glosas');
  redirect(withWarnings(`/financeiro/glosas/${id}?ok=${ok}`, warnings));
};

/** Proposta de glosa pelo gestor ou fiscal designado, sobre uma medição ou uma nota. */
export async function createGlosa(_prev: FormState, fd: FormData): Promise<FormState> {
  const target = text(fd, 'target');
  const [kind, targetId] = target.split(':');
  let r: FinanceWriteResult;
  try {
    r = await api<FinanceWriteResult>(`/v1/contracts/${enc(text(fd, 'contractId'))}/glosas`, {
      method: 'POST',
      headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
      body: JSON.stringify({
        measurementId: kind === 'medicao' ? targetId : null,
        invoiceId: kind === 'nota' ? targetId : null,
        contractItemId: orNull(fd, 'contractItemId'),
        reason: text(fd, 'reason'),
        legalBasis: orNull(fd, 'legalBasis'),
        amount: toDecimal(text(fd, 'amount')),
      }),
    });
  } catch (error) {
    const s = stateFromError(error, formValues(fd));
    const targetError = s.fieldErrors?.invoiceId ?? s.fieldErrors?.measurementId;
    if (targetError) s.fieldErrors = { ...s.fieldErrors, target: targetError };
    return s;
  }
  return go(r.id, 'proposta', r.warnings);
}

/** Análise, decisão, contestação, reversão e cancelamento, sempre com fundamentação. */
export async function glosaStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const action = text(fd, 'action');
  const reversal = toDecimal(text(fd, 'reversalAmount'));
  try {
    await api(`/v1/glosas/${enc(id)}/actions`, {
      method: 'POST',
      body: JSON.stringify({
        action,
        notes: text(fd, 'notes'),
        ...(action === 'reverter' && reversal ? { reversalAmount: reversal } : {}),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, action);
}
