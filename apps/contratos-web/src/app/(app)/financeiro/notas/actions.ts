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

const go = (id: string, ok: string, warnings?: string[]): never => {
  revalidatePath(`/financeiro/notas/${id}`);
  revalidatePath('/financeiro/notas');
  redirect(withWarnings(`/financeiro/notas/${id}?ok=${ok}`, warnings));
};

/** O arquivo não volta ao formulário; o erro de envio aparece no campo dele. */
function fileError(error: unknown, fd: FormData): FormState {
  const values = formValues(fd);
  delete values.arquivo;
  return stateFromError(error, values);
}

const json = <T>(fd: FormData, key: string): T[] => {
  try {
    const parsed: unknown = JSON.parse(text(fd, key) || '[]');
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

/** Itens e medições vêm do editor; linhas sem quantidade ou sem valor ficam de fora. */
function body(fd: FormData) {
  const items = json<{
    contractItemId: string | null;
    description: string;
    quantity: string;
    unitPrice: string;
  }>(fd, 'items')
    .filter((r) => r.quantity?.trim())
    .map((r) => ({
      contractItemId: r.contractItemId,
      description: r.description.trim(),
      quantity: toDecimal(r.quantity),
      unitPrice: toDecimal(r.unitPrice || '0'),
    }));
  const measurements = json<{ measurementId: string; amount: string }>(fd, 'measurements')
    .filter((m) => m.amount?.trim())
    .map((m) => ({ measurementId: m.measurementId, amount: toDecimal(m.amount) }));
  return {
    kind: text(fd, 'kind'),
    number: text(fd, 'number').trim(),
    series: text(fd, 'series').trim(),
    accessKey: orNull(fd, 'accessKey'),
    issuerTaxId: orNull(fd, 'issuerTaxId'),
    issuerMismatchReason: orNull(fd, 'issuerMismatchReason'),
    issuedOn: text(fd, 'issuedOn'),
    receivedOn: text(fd, 'receivedOn'),
    competence: orNull(fd, 'competence'),
    periodStart: orNull(fd, 'periodStart'),
    periodEnd: orNull(fd, 'periodEnd'),
    grossAmount: toDecimal(text(fd, 'grossAmount')),
    discountAmount: toDecimal(text(fd, 'discountAmount')) || '0',
    reportedWithholdingsAmount: toDecimal(text(fd, 'reportedWithholdingsAmount')) || '0',
    description: orNull(fd, 'description'),
    items,
    measurements,
  };
}

export async function createInvoice(_prev: FormState, fd: FormData): Promise<FormState> {
  let r: FinanceWriteResult;
  try {
    const contractId = text(fd, 'contractId');
    const fileId = await uploadFinanceFile(fd, contractId, 'nota_fiscal');
    r = await api<FinanceWriteResult>(`/v1/contracts/${enc(contractId)}/invoices`, {
      method: 'POST',
      headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
      body: JSON.stringify({ ...body(fd), ...(fileId ? { fileId } : {}) }),
    });
  } catch (error) {
    return fileError(error, fd);
  }
  return go(r.id, 'criada', r.warnings);
}

export async function updateInvoice(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  let r: FinanceWriteResult;
  try {
    const fileId = await uploadFinanceFile(fd, text(fd, 'contractId'), 'nota_fiscal');
    r = await api<FinanceWriteResult>(`/v1/invoices/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...body(fd), ...(fileId ? { fileId } : {}) }),
    });
  } catch (error) {
    return fileError(error, fd);
  }
  return go(id, 'salva', r.warnings);
}

/** Passos da conferência (iniciar, encaminhar, pedir correção, rejeitar, cancelar). */
export async function invoiceStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const action = text(fd, 'action');
  try {
    await api(`/v1/invoices/${enc(id)}/actions`, {
      method: 'POST',
      body: JSON.stringify({ action, notes: orNull(fd, 'notes') ?? orNull(fd, 'reason') }),
    });
  } catch (error) {
    const s = stateFromError(error, formValues(fd));
    // O diálogo de motivo chama o campo de "reason"; a API devolve o erro em "notes".
    if (s.fieldErrors?.notes) s.fieldErrors.reason = s.fieldErrors.notes;
    return s;
  }
  return go(id, action);
}

export async function addInvoiceReview(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/invoices/${enc(id)}/reviews`, {
      method: 'POST',
      body: JSON.stringify({ kind: text(fd, 'kind'), notes: text(fd, 'notes') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, 'registro');
}

/** Atesto (ou devolução) do gestor ou fiscal designado. */
export async function attestInvoice(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const decision = text(fd, 'decision');
  const amount = toDecimal(text(fd, 'attestedAmount'));
  try {
    await api(`/v1/invoices/${enc(id)}/attest`, {
      method: 'POST',
      body: JSON.stringify({
        decision,
        opinion: text(fd, 'opinion'),
        ...(amount ? { attestedAmount: amount } : {}),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, decision === 'atestar' ? 'atestada' : 'devolvida');
}
