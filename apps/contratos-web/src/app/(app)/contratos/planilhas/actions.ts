'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { toDecimal } from '@/lib/finance-ui';

const enc = encodeURIComponent;
const dec = (v: string | undefined) => {
  const s = (v ?? '').trim();
  return s ? toDecimal(s) : null;
};

/** Planilha de uma categoria profissional do contrato (postos, convenção, data-base). */
export async function createCostSheet(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const baseMonth = Number.parseInt(text(fd, 'baseMonth'), 10);
  try {
    await api(`/v1/contracts/${enc(contractId)}/cost-sheets`, {
      method: 'POST',
      body: JSON.stringify({
        category: text(fd, 'category'),
        cboCode: orNull(fd, 'cboCode'),
        positions: dec(text(fd, 'positions')) ?? '',
        workload: orNull(fd, 'workload'),
        collectiveAgreement: orNull(fd, 'collectiveAgreement'),
        agreementRegistration: orNull(fd, 'agreementRegistration'),
        baseMonth: Number.isFinite(baseMonth) ? baseMonth : null,
        contractItemId: orNull(fd, 'contractItemId'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}/planilhas`);
  redirect(`/contratos/${contractId}/planilhas?ok=planilha`);
}

/** Nova versão (original, proposta, analisada ou aprovada), copiando as rubricas de outra. */
export async function createCostVersion(_prev: FormState, fd: FormData): Promise<FormState> {
  let r: { id: string };
  try {
    r = await api<{ id: string }>(`/v1/cost-sheets/${enc(text(fd, 'sheetId'))}/versions`, {
      method: 'POST',
      body: JSON.stringify({
        kind: text(fd, 'kind'),
        changeId: orNull(fd, 'changeId'),
        referenceDate: text(fd, 'referenceDate'),
        agreementValidFrom: orNull(fd, 'agreementValidFrom'),
        agreementValidTo: orNull(fd, 'agreementValidTo'),
        notes: orNull(fd, 'notes'),
        copyFromVersionId: orNull(fd, 'copyFromVersionId'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect(`/contratos/planilhas/versoes/${r.id}?ok=versao`);
}

interface LineDraft {
  module: string;
  component: string;
  kind: string;
  amount: string;
  percentage: string;
  baseNote: string;
}

/** Rubricas da versão em rascunho (substituem todas) e os dados da versão. */
export async function saveCostVersion(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  let lines: LineDraft[] = [];
  try {
    lines = JSON.parse(text(fd, 'lines') || '[]') as LineDraft[];
  } catch {
    lines = [];
  }
  try {
    await api(`/v1/cost-sheet-versions/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        referenceDate: text(fd, 'referenceDate') || undefined,
        agreementValidFrom: orNull(fd, 'agreementValidFrom'),
        agreementValidTo: orNull(fd, 'agreementValidTo'),
        notes: orNull(fd, 'notes'),
        lines: lines
          .filter((l) => l.component.trim() || l.amount.trim())
          .map((l) => ({
            module: l.module.trim(),
            component: l.component.trim(),
            kind: l.kind,
            amount: dec(l.amount) ?? '',
            percentage: dec(l.percentage),
            baseNote: l.baseNote.trim() || null,
          })),
      }),
    });
  } catch (error) {
    const s = stateFromError(error, formValues(fd));
    const p = (error as { problem?: { errors?: { field: string; message: string }[] } }).problem;
    for (const e of p?.errors ?? []) {
      const m = /^lines\.(\d+)\.(\w+)/.exec(e.field);
      if (m) s.fieldErrors = { ...s.fieldErrors, [`line.${m[1]}.${m[2]}`]: e.message };
    }
    return s;
  }
  redirect(`/contratos/planilhas/versoes/${id}?ok=salva`);
}

/** Fecha a versão: as rubricas não mudam mais e ela pode servir de base ou de cálculo. */
export async function closeCostVersion(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/cost-sheet-versions/${enc(id)}/close`, { method: 'POST', body: '{}' });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect(`/contratos/planilhas/versoes/${id}?ok=fechada`);
}
