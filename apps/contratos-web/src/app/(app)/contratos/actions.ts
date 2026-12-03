'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};
const orNull = (v: string) => (v === '' ? null : v);

/** Valor digitado em reais ("1.250.000,50" ou "1250000.50") → "1250000.50". */
function toDecimal(raw: string): string {
  const v = raw.replace(/\s|R\$/g, '');
  return v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
}

function parseItems(raw: string) {
  try {
    const rows = JSON.parse(raw || '[]') as {
      description: string;
      unit: string;
      quantity: string;
      unitPrice: string;
    }[];
    return rows
      .filter((r) => r.description.trim() || r.quantity || r.unitPrice)
      .map((r) => ({
        description: r.description,
        unit: r.unit,
        quantity: toDecimal(r.quantity),
        unitPrice: toDecimal(r.unitPrice),
      }));
  } catch {
    return [];
  }
}

function contractBody(fd: FormData) {
  return {
    organizationId: text(fd, 'organizationId'),
    managingUnitId: orNull(text(fd, 'managingUnitId')),
    supplierId: text(fd, 'supplierId'),
    number: text(fd, 'number'),
    processNumber: text(fd, 'processNumber'),
    object: text(fd, 'object'),
    categoryId: text(fd, 'categoryId'),
    procurementOrigin: text(fd, 'procurementOrigin'),
    biddingModality: orNull(text(fd, 'biddingModality')),
    signedOn: orNull(text(fd, 'signedOn')),
    startsOn: text(fd, 'startsOn'),
    endsOn: text(fd, 'endsOn'),
    globalValue: toDecimal(text(fd, 'globalValue')),
    notes: text(fd, 'notes'),
    items: parseItems(text(fd, 'items')),
  };
}

export async function createContract(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/contracts', {
      method: 'POST',
      body: JSON.stringify(contractBody(fd)),
    }));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/contratos');
  redirect(`/contratos/${id}?ok=criado`);
}

export async function updateContract(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const draft = text(fd, 'status') === 'draft';
  const reason = text(fd, 'reason');
  const version = Number(text(fd, 'version'));
  const body = draft
    ? { ...contractBody(fd), version, ...(reason ? { reason } : {}) }
    : {
        managingUnitId: orNull(text(fd, 'managingUnitId')),
        processNumber: text(fd, 'processNumber'),
        categoryId: text(fd, 'categoryId'),
        procurementOrigin: text(fd, 'procurementOrigin'),
        biddingModality: orNull(text(fd, 'biddingModality')),
        signedOn: orNull(text(fd, 'signedOn')),
        notes: text(fd, 'notes'),
        reason,
        version,
      };
  try {
    await api(`/v1/contracts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${id}`);
  redirect(`/contratos/${id}?ok=salvo`);
}

/** Ações da página do contrato que só pedem motivo (ou nada). */
export async function contractAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op');
  const reason = text(fd, 'reason');
  const path = `/v1/contracts/${encodeURIComponent(id)}`;
  const calls: Record<string, [string, unknown, string]> = {
    approve: [`${path}/approve`, {}, 'aprovado'],
    suspend: [`${path}/status`, { action: 'suspend', reason }, 'suspenso'],
    resume: [`${path}/status`, { action: 'resume', reason }, 'retomado'],
    close: [`${path}/status`, { action: 'close', reason }, 'encerrado'],
    cancel: [`${path}/cancel`, { reason }, 'cancelado'],
  };
  const call = calls[op];
  if (!call) return { message: 'Ação desconhecida.' };
  try {
    await api(call[0], { method: 'POST', body: JSON.stringify(call[1]) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${id}`);
  redirect(`/contratos/${id}?ok=${call[2]}`);
}

export async function designate(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'contractId');
  try {
    await api(`/v1/contracts/${encodeURIComponent(id)}/designations`, {
      method: 'POST',
      body: JSON.stringify({
        membershipId: text(fd, 'membershipId'),
        role: text(fd, 'role'),
        isSubstitute: fd.get('isSubstitute') === 'on',
        actNumber: text(fd, 'actNumber'),
        startsOn: text(fd, 'startsOn'),
        endsOn: orNull(text(fd, 'endsOn')),
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${id}`);
  redirect(`/contratos/${id}?ok=designado`);
}

export async function revokeDesignation(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/designations/${encodeURIComponent(text(fd, 'id'))}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?ok=revogado`);
}
