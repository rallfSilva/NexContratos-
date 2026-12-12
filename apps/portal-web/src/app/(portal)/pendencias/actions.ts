'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, multipart, stateFromError } from '@/lib/form';

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);
/** "1.500,00" ou "1500,00" viram "1500.00"; sem vírgula, o valor segue como foi digitado. */
const toDecimal = (v: string) => (v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);

export async function respondRequest(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  if (!isUuid(id)) return { message: 'Solicitação inválida.' };
  try {
    await api(`/v1/portal/requests/${id}/response`, {
      method: 'POST',
      body: multipart(fd, { responseText: text(fd, 'responseText') || null }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/pendencias');
  redirect(`/solicitacoes/${id}?ok=resposta`);
}

export async function sendProof(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  if (!isUuid(id)) return { message: 'Obrigação inválida.' };
  try {
    await api(`/v1/portal/obligations/${id}/proof`, {
      method: 'POST',
      body: multipart(fd, { note: text(fd, 'note') || null }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/pendencias');
  redirect(`/obrigacoes/${id}?ok=comprovacao`);
}

export async function sendDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  if (!isUuid(contractId)) return { message: 'Contrato inválido.' };
  const replacesId = text(fd, 'replacesId');
  try {
    await api(`/v1/portal/contracts/${contractId}/sent-documents`, {
      method: 'POST',
      body: multipart(fd, {
        title: text(fd, 'title'),
        description: text(fd, 'description') || null,
        replacesId: isUuid(replacesId) ? replacesId : null,
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?ok=documento#documentos-enviados`);
}

export async function sendMeasurementDocuments(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  if (!isUuid(id)) return { message: 'Medição inválida.' };
  try {
    await api(`/v1/portal/measurements/${id}/documents`, {
      method: 'POST',
      body: multipart(fd, {}),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/medicoes/${id}`);
  redirect(`/medicoes/${id}?ok=documentos`);
}

export async function sendInvoice(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  if (!isUuid(contractId)) return { message: 'Contrato inválido.' };
  const measurementId = text(fd, 'measurementId');
  try {
    await api(`/v1/portal/contracts/${contractId}/invoices`, {
      method: 'POST',
      body: multipart(fd, {
        number: text(fd, 'number'),
        series: text(fd, 'series') || null,
        issuedOn: text(fd, 'issuedOn'),
        amount: toDecimal(text(fd, 'amount')),
        measurementId: isUuid(measurementId) ? measurementId : null,
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  if (isUuid(measurementId)) redirect(`/medicoes/${measurementId}?ok=nota`);
  redirect(`/contratos/${contractId}?ok=nota#notas-fiscais`);
}
