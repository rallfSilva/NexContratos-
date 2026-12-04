'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { checked, orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { toDecimal } from '@/lib/finance-ui';

const enc = encodeURIComponent;
const BASE = '/contratos/alteracoes/configuracoes';

/** Modelo de documento novo (o HTML é conferido na API: sem scripts nem conteúdo externo). */
export async function createTemplate(_prev: FormState, fd: FormData): Promise<FormState> {
  let r: { id: string };
  try {
    r = await api<{ id: string }>('/v1/change-document-templates', {
      method: 'POST',
      body: JSON.stringify({
        kind: text(fd, 'kind'),
        name: text(fd, 'name'),
        description: orNull(fd, 'description'),
        bodyHtml: text(fd, 'bodyHtml'),
        isDefault: checked(fd, 'isDefault'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(BASE);
  redirect(`${BASE}/modelos/${r.id}?ok=criado`);
}

export async function updateTemplate(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/change-document-templates/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: text(fd, 'name'),
        description: orNull(fd, 'description'),
        bodyHtml: text(fd, 'bodyHtml'),
        isDefault: checked(fd, 'isDefault'),
        active: checked(fd, 'active'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(BASE);
  redirect(`${BASE}/modelos/${id}?ok=salvo`);
}

/** Índice de reajuste (IPCA, INPC, IGP-M ou próprio do órgão). */
export async function createIndex(_prev: FormState, fd: FormData): Promise<FormState> {
  const series = Number.parseInt(text(fd, 'sgsSeries'), 10);
  let r: { id: string };
  try {
    r = await api<{ id: string }>('/v1/adjustment-indices', {
      method: 'POST',
      body: JSON.stringify({
        code: text(fd, 'code'),
        name: text(fd, 'name'),
        source: text(fd, 'source'),
        sourceUrl: text(fd, 'sourceUrl'),
        sgsSeries: Number.isFinite(series) ? series : null,
        description: orNull(fd, 'description'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect(`${BASE}/indices/${r.id}?ok=criado`);
}

export async function toggleIndex(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/adjustment-indices/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: text(fd, 'active') === 'true' }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect(`${BASE}/indices/${id}?ok=situacao`);
}

/** Valor mensal do índice, sempre com a fonte; correção de um valor vigente exige motivo. */
export async function addIndexValue(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'indexId');
  const rate = text(fd, 'monthlyRate').trim();
  const number = text(fd, 'indexNumber').trim();
  try {
    await api(`/v1/adjustment-indices/${enc(id)}/values`, {
      method: 'POST',
      body: JSON.stringify({
        referenceMonth: text(fd, 'referenceMonth'),
        monthlyRate: rate ? toDecimal(rate) : null,
        indexNumber: number ? toDecimal(number) : null,
        sourceReference: text(fd, 'sourceReference'),
        supersedesId: orNull(fd, 'supersedesId'),
        reason: orNull(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect(`${BASE}/indices/${id}?ok=${text(fd, 'supersedesId') ? 'corrigido' : 'valor'}`);
}
