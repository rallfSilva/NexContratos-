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
  revalidatePath(`/financeiro/empenhos/${id}`);
  revalidatePath('/financeiro/empenhos');
  redirect(withWarnings(`/financeiro/empenhos/${id}?ok=${ok}`, warnings));
};

/** Distribuição por item vem do editor como JSON; linhas sem valor ficam de fora. */
function items(fd: FormData): { contractItemId: string; amount: string }[] {
  try {
    const parsed: unknown = JSON.parse(text(fd, 'items') || '[]');
    if (!Array.isArray(parsed)) return [];
    return (parsed as { contractItemId: string; amount: string }[])
      .map((r) => ({ contractItemId: r.contractItemId, amount: toDecimal(r.amount ?? '') }))
      .filter((r) => r.amount !== '');
  } catch {
    return [];
  }
}

const fields = (fd: FormData) => ({
  number: text(fd, 'number').trim(),
  issuedOn: text(fd, 'issuedOn'),
  kind: text(fd, 'kind'),
  processNumber: orNull(fd, 'processNumber'),
  budgetUnit: orNull(fd, 'budgetUnit'),
  programWork: orNull(fd, 'programWork'),
  expenseNature: orNull(fd, 'expenseNature'),
  fundingSource: orNull(fd, 'fundingSource'),
  allocationCode: orNull(fd, 'allocationCode'),
  description: orNull(fd, 'description'),
});

export async function createCommitment(_prev: FormState, fd: FormData): Promise<FormState> {
  let r: FinanceWriteResult;
  try {
    r = await api<FinanceWriteResult>(`/v1/contracts/${enc(text(fd, 'contractId'))}/commitments`, {
      method: 'POST',
      headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
      body: JSON.stringify({
        ...fields(fd),
        initialAmount: toDecimal(text(fd, 'initialAmount')),
        documentNumber: orNull(fd, 'documentNumber'),
        items: items(fd),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(r.id, 'criado', r.warnings);
}

export async function updateCommitment(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  let r: FinanceWriteResult;
  try {
    const rpStatus = text(fd, 'rpStatus');
    r = await api<FinanceWriteResult>(`/v1/commitments/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...fields(fd),
        rpStatus,
        rpInscribedOn: rpStatus === 'nao_inscrito' ? null : orNull(fd, 'rpInscribedOn'),
        rpDocument: rpStatus === 'nao_inscrito' ? null : orNull(fd, 'rpDocument'),
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, 'salvo', r.warnings);
}

/** Reforço, anulação (parcial ou total) e estorno de movimento. */
export async function moveCommitment(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const kind = text(fd, 'kind');
  let r: FinanceWriteResult;
  try {
    r = await api<FinanceWriteResult>(`/v1/commitments/${enc(id)}/movements`, {
      method: 'POST',
      headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
      body: JSON.stringify({
        kind,
        movedOn: text(fd, 'movedOn'),
        justification: text(fd, 'justification'),
        documentNumber: orNull(fd, 'documentNumber'),
        ...(kind === 'reforco' || kind === 'anulacao_parcial'
          ? { amount: toDecimal(text(fd, 'amount')) }
          : {}),
        ...(kind === 'estorno' ? { reversesMovementId: text(fd, 'reversesMovementId') } : {}),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, `mov-${kind}`, r.warnings);
}
