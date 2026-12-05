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
  const values = formValues(fd);
  delete values.arquivo;
  try {
    const file = fd.get('arquivo');
    let fileId: string | null = null;
    if (file instanceof File && file.size > 0) {
      const multipart = new FormData();
      multipart.set('arquivo', file, file.name);
      ({ fileId } = await api<{ fileId: string }>('/v1/adjustment-indices/files', {
        method: 'POST',
        body: multipart,
      }));
    }
    await api(`/v1/adjustment-indices/${enc(id)}/values`, {
      method: 'POST',
      body: JSON.stringify({
        referenceMonth: text(fd, 'referenceMonth'),
        monthlyRate: rate ? toDecimal(rate) : null,
        indexNumber: number ? toDecimal(number) : null,
        sourceReference: text(fd, 'sourceReference'),
        supersedesId: orNull(fd, 'supersedesId'),
        reason: orNull(fd, 'reason'),
        fileId,
      }),
    });
  } catch (error) {
    return stateFromError(error, values);
  }
  redirect(`${BASE}/indices/${id}?ok=${text(fd, 'supersedesId') ? 'corrigido' : 'valor'}`);
}

// ------------------------------------------------------------- tipos, limites e fluxos

/** "25,5" → "25.5" (percentual digitado em português). */
const pctDecimal = (v: string) => v.trim().replace(/\./g, '').replace(',', '.');

/** Tipo de alteração: nome, instrumento padrão, fundamento e situação, sempre com motivo. */
export async function updateChangeType(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/contract-change-types/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: text(fd, 'name'),
        defaultInstrument: text(fd, 'defaultInstrument'),
        legalBasis: orNull(fd, 'legalBasis'),
        active: checked(fd, 'active'),
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(BASE);
  redirect(`${BASE}?aba=tipos&ok=tipo`);
}

/** Limites de acréscimo e supressão do regime, com motivo. */
export async function updateLimitRule(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/change-limit-rules/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        additionsPct: pctDecimal(text(fd, 'additionsPct')),
        suppressionsPct: pctDecimal(text(fd, 'suppressionsPct')),
        legalBasis: orNull(fd, 'legalBasis'),
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(BASE);
  redirect(`${BASE}?aba=limites&ok=limite`);
}

/** Etapas do fluxo (JSON do editor), com motivo; a API confere a ordem e os perfis. */
export async function updateWorkflowSteps(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  let steps: unknown = [];
  try {
    steps = JSON.parse(text(fd, 'steps') || '[]');
  } catch {
    steps = [];
  }
  try {
    await api(`/v1/change-workflows/${enc(id)}/steps`, {
      method: 'PUT',
      body: JSON.stringify({ steps, reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(BASE);
  redirect(`${BASE}?aba=fluxos&ok=fluxo`);
}
