'use server';

import { randomUUID } from 'node:crypto';
import type { FinanceWriteResult } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { uploadFinanceFile } from '@/lib/finance-files';
import { toDecimal, withholdingRows, withWarnings } from '@/lib/finance-ui';

const enc = encodeURIComponent;

const go = (id: string, ok: string, warnings?: string[]): never => {
  revalidatePath(`/financeiro/liquidacoes/${id}`);
  revalidatePath('/financeiro/liquidacoes');
  revalidatePath('/financeiro/pagamentos');
  redirect(withWarnings(`/financeiro/liquidacoes/${id}?ok=${ok}`, warnings));
};

export async function createLiquidation(_prev: FormState, fd: FormData): Promise<FormState> {
  const invoiceId = text(fd, 'invoiceId');
  let r: FinanceWriteResult;
  try {
    const fileId = await uploadFinanceFile(fd, text(fd, 'contractId'), 'liquidacao');
    r = await api<FinanceWriteResult>(`/v1/invoices/${enc(invoiceId)}/liquidations`, {
      method: 'POST',
      headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
      body: JSON.stringify({
        commitmentId: text(fd, 'commitmentId'),
        documentNumber: text(fd, 'documentNumber').trim(),
        liquidatedOn: text(fd, 'liquidatedOn'),
        grossAmount: toDecimal(text(fd, 'grossAmount')),
        deductionsAmount: toDecimal(text(fd, 'deductionsAmount')) || '0',
        notes: orNull(fd, 'notes'),
        withholdings: withholdingRows(text(fd, 'withholdings')),
        fileId,
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/financeiro/notas/${invoiceId}`);
  return go(r.id, 'criada', r.warnings);
}

/** Retenções informadas depois da liquidação (ex.: guia emitida no pagamento). */
export async function addWithholdings(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const rate = text(fd, 'rate').trim();
  let r: FinanceWriteResult;
  try {
    r = await api<FinanceWriteResult>(`/v1/liquidations/${enc(id)}/withholdings`, {
      method: 'POST',
      body: JSON.stringify({
        withheldOn: text(fd, 'withheldOn'),
        withholdings: [
          {
            withholdingTypeId: text(fd, 'withholdingTypeId'),
            baseAmount: toDecimal(text(fd, 'baseAmount')) || '0',
            rate: rate ? toDecimal(rate) : null,
            amount: toDecimal(text(fd, 'amount')),
            notes: orNull(fd, 'notes'),
          },
        ],
      }),
    });
  } catch (error) {
    const s = stateFromError(error, formValues(fd));
    // A API aponta o erro em withholdings.0.campo; o diálogo mostra a mensagem geral.
    if (s.fieldErrors?.withholdings) s.message = s.fieldErrors.withholdings;
    return s;
  }
  return go(id, 'retencao', r.warnings);
}

export async function reverseLiquidation(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/liquidations/${enc(id)}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, 'estornada');
}
