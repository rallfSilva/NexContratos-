'use server';

import { randomUUID } from 'node:crypto';
import type { FinanceWriteResult } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { uploadFinanceFile } from '@/lib/finance-files';
import { toDecimal, withWarnings } from '@/lib/finance-ui';

const enc = encodeURIComponent;

export async function createPayment(_prev: FormState, fd: FormData): Promise<FormState> {
  const liquidationId = text(fd, 'liquidationId');
  let r: FinanceWriteResult;
  try {
    const fileId = await uploadFinanceFile(fd, text(fd, 'contractId'), 'pagamento');
    r = await api<FinanceWriteResult>(`/v1/liquidations/${enc(liquidationId)}/payments`, {
      method: 'POST',
      headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
      body: JSON.stringify({
        documentNumber: text(fd, 'documentNumber').trim(),
        paidOn: text(fd, 'paidOn'),
        netAmount: toDecimal(text(fd, 'netAmount')),
        withheldAmount: toDecimal(text(fd, 'withheldAmount')) || '0',
        fundingSource: orNull(fd, 'fundingSource'),
        outOfOrderReason: orNull(fd, 'outOfOrderReason'),
        bankAccountId: orNull(fd, 'bankAccountId'),
        fileId,
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/financeiro/liquidacoes/${liquidationId}`);
  revalidatePath('/financeiro/pagamentos');
  redirect(withWarnings(`/financeiro/pagamentos/${r.id}?ok=criado`, r.warnings));
}

export async function reversePayment(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/payments/${enc(id)}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/financeiro/pagamentos/${id}`);
  revalidatePath('/financeiro/pagamentos');
  redirect(`/financeiro/pagamentos/${id}?ok=estornado`);
}
