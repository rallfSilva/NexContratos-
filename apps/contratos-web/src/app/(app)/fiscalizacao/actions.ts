'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { fromLocalInput } from '@/lib/inspection-ui';

const enc = encodeURIComponent;

const goInspection = (id: string, ok: string, anchor = ''): never => {
  revalidatePath(`/fiscalizacao/inspecoes/${id}`);
  revalidatePath('/fiscalizacao');
  redirect(`/fiscalizacao/inspecoes/${id}?ok=${ok}${anchor}`);
};

/** Data e hora digitadas (hora do órgão); inválida vira erro do campo. */
function when(fd: FormData, key: string, required: boolean): string | null | FormState {
  const raw = text(fd, key).trim();
  if (!raw) return required ? { fieldErrors: { [key]: 'informe a data e a hora' } } : null;
  return fromLocalInput(raw) ?? { fieldErrors: { [key]: 'data e hora inválidas' } };
}
const isError = (v: unknown): v is FormState => typeof v === 'object' && v !== null;

export async function scheduleInspection(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const start = when(fd, 'scheduledStart', true);
  const end = when(fd, 'scheduledEnd', false);
  for (const v of [start, end]) {
    if (isError(v))
      return { message: 'Revise os campos destacados.', ...v, values: formValues(fd) };
  }
  let id: string;
  try {
    ({ id } = await api<{ id: string }>(`/v1/contracts/${enc(contractId)}/inspections`, {
      method: 'POST',
      // A chave evita agendar duas vezes quando o envio é repetido (rede ruim no campo).
      headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
      body: JSON.stringify({
        kind: text(fd, 'kind'),
        scheduledStart: start,
        scheduledEnd: end,
        location: orNull(fd, 'location'),
        responsibleMembershipId: text(fd, 'responsibleMembershipId'),
        objective: text(fd, 'objective'),
        description: orNull(fd, 'description'),
        checklistVersionId: orNull(fd, 'checklistVersionId'),
      }),
    }));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/fiscalizacao');
  redirect(`/fiscalizacao/inspecoes/${id}?ok=agendada`);
}

export async function rescheduleInspection(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const start = when(fd, 'scheduledStart', true);
  const end = when(fd, 'scheduledEnd', false);
  for (const v of [start, end]) {
    if (isError(v))
      return { message: 'Revise os campos destacados.', ...v, values: formValues(fd) };
  }
  try {
    await api(`/v1/inspections/${enc(id)}/reschedule`, {
      method: 'POST',
      body: JSON.stringify({
        scheduledStart: start,
        scheduledEnd: end,
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goInspection(id, 'reagendada');
}

/** Iniciar ou cancelar (com motivo). */
export async function inspectionStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op');
  if (op !== 'start' && op !== 'cancel') return { message: 'Operação desconhecida.' };
  try {
    await api(`/v1/inspections/${enc(id)}/${op}`, {
      method: 'POST',
      body: JSON.stringify(op === 'cancel' ? { reason: text(fd, 'reason') } : {}),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goInspection(id, op === 'start' ? 'iniciada' : 'cancelada');
}

export async function updateInspectionNotes(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/inspections/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        observations: orNull(fd, 'observations'),
        pendingIssues: orNull(fd, 'pendingIssues'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goInspection(id, 'anotacoes', '#anotacoes');
}

export async function completeInspection(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/inspections/${enc(id)}/complete`, {
      method: 'POST',
      body: JSON.stringify({
        result: text(fd, 'result'),
        observations: orNull(fd, 'observations'),
        pendingIssues: orNull(fd, 'pendingIssues'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goInspection(id, 'concluida');
}

/** Resposta a uma pergunta do roteiro. Fica na mesma tela (sem redirecionar) para seguir rápido. */
export async function answerItem(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'inspectionId');
  const itemId = text(fd, 'itemId');
  const type = text(fd, 'responseType');
  const value = text(fd, 'value').trim();
  const body: Record<string, unknown> = { observation: orNull(fd, 'observation') };
  if (type === 'conformity') body.conformity = value || null;
  else if (type === 'yes_no') body.booleanValue = value === '' ? null : value === 'sim';
  else if (type === 'number') body.numberValue = value.replace(',', '.') || null;
  else if (type === 'date') body.dateValue = value || null;
  else body.textValue = value || null;
  try {
    await api(`/v1/inspections/${enc(id)}/responses/${enc(itemId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  } catch (error) {
    const state = stateFromError(error, formValues(fd));
    const firstField = Object.values(state.fieldErrors ?? {})[0];
    return { ...state, message: firstField ?? state.message };
  }
  revalidatePath(`/fiscalizacao/inspecoes/${id}`);
  return { message: 'Resposta salva.', values: { saved: '1' } };
}

const EVIDENCE_TARGETS = new Set([
  'inspections',
  'occurrences',
  'corrective-actions',
  'communications',
  'measurements',
]);

/** Volta para a tela de origem (só caminhos internos da fiscalização). */
const back = (fd: FormData, ok: string): never => {
  const raw = text(fd, 'back');
  const path = /^\/fiscalizacao\/[a-z-]+\/[0-9a-f-]{36}$/i.test(raw) ? raw : '/fiscalizacao';
  revalidatePath(path);
  redirect(`${path}?ok=${ok}#evidencias`);
};

/** Evidência de qualquer registro (multipart para a API: `dados` + `arquivo`). */
export async function addEvidence(_prev: FormState, fd: FormData): Promise<FormState> {
  const target = text(fd, 'target');
  const targetId = text(fd, 'targetId');
  if (!EVIDENCE_TARGETS.has(target)) return { message: 'Registro desconhecido.' };
  const file = fd.get('arquivo');
  if (!(file instanceof File) || file.size === 0) {
    return {
      message: 'Escolha ou tire a foto/arquivo.',
      fieldErrors: { arquivo: 'anexe o arquivo' },
    };
  }
  const consent = fd.get('locationConsent') === 'on';
  const lat = Number.parseFloat(text(fd, 'latitude'));
  const lon = Number.parseFloat(text(fd, 'longitude'));
  const acc = Number.parseFloat(text(fd, 'accuracyM'));
  const hasPoint = consent && Number.isFinite(lat) && Number.isFinite(lon);
  const multipart = new FormData();
  multipart.set(
    'dados',
    JSON.stringify({
      description: orNull(fd, 'description'),
      ...(target === 'inspections' ? { checklistItemId: orNull(fd, 'checklistItemId') } : {}),
      capturedAt: file.lastModified ? new Date(file.lastModified).toISOString() : null,
      locationConsent: consent,
      latitude: hasPoint ? lat : null,
      longitude: hasPoint ? lon : null,
      accuracyM: hasPoint && Number.isFinite(acc) ? acc : null,
    }),
  );
  multipart.set('arquivo', file, file.name);
  try {
    await api(`/v1/${target}/${enc(targetId)}/evidences`, { method: 'POST', body: multipart });
  } catch (error) {
    const values = formValues(fd);
    delete values.arquivo;
    return stateFromError(error, values);
  }
  return back(fd, 'evidencia');
}

export async function cancelEvidence(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api(`/v1/inspection-evidences/${enc(text(fd, 'id'))}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return back(fd, 'evidencia-cancelada');
}
