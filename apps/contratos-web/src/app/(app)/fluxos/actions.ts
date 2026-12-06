'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const id = (fd: FormData, k = 'id') => encodeURIComponent(text(fd, k));

async function post(fd: FormData, path: string, body: object, back: string): Promise<FormState> {
  try {
    await api(path, { method: 'POST', body: JSON.stringify(body) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(back.split('?')[0]!);
  redirect(back);
}

/** Inicia um processo administrativo avulso pelo fluxo genérico. */
export async function startProcess(_p: FormState, fd: FormData): Promise<FormState> {
  const amount = text(fd, 'amount').replace(/\./g, '').replace(',', '.').trim();
  let created: { id: string };
  try {
    created = await api<{ id: string }>('/v1/workflow-instances', {
      method: 'POST',
      body: JSON.stringify({
        definitionId: text(fd, 'definitionId'),
        title: text(fd, 'title'),
        processNumber: orNull(fd, 'processNumber'),
        unitId: orNull(fd, 'unitId'),
        amount: amount ? Number(amount) : null,
        notes: orNull(fd, 'notes'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/fluxos');
  redirect(`/fluxos/${created.id}?ok=iniciado`);
}

export async function decideTask(_p: FormState, fd: FormData) {
  return post(
    fd,
    `/v1/workflow-tasks/${id(fd, 'taskId')}/decide`,
    {
      outcome: text(fd, 'outcome'),
      justification: orNull(fd, 'justification'),
      version: Number(text(fd, 'version')) || undefined,
    },
    `/fluxos/${id(fd)}?ok=decidida`,
  );
}

export async function claimWorkflowTask(_p: FormState, fd: FormData) {
  const op = text(fd, 'op') === 'release' ? 'release' : 'claim';
  return post(fd, `/v1/workflow-tasks/${id(fd, 'taskId')}/${op}`, {}, `/fluxos/${id(fd)}?ok=${op}`);
}

export async function extendTask(_p: FormState, fd: FormData) {
  return post(
    fd,
    `/v1/workflow-tasks/${id(fd, 'taskId')}/extend`,
    {
      days: Number(text(fd, 'days')),
      businessDays: text(fd, 'businessDays') !== 'false',
      reason: text(fd, 'reason'),
    },
    `/fluxos/${id(fd)}?ok=prorrogada`,
  );
}

export async function forwardTask(_p: FormState, fd: FormData) {
  const [type, assigneeId] = text(fd, 'assignee').split(':');
  return post(
    fd,
    `/v1/workflow-tasks/${id(fd, 'taskId')}/forward`,
    { assigneeType: type, assigneeId, justification: text(fd, 'justification') },
    `/fluxos/${id(fd)}?ok=encaminhada`,
  );
}

export async function complementInstance(_p: FormState, fd: FormData) {
  return post(
    fd,
    `/v1/workflow-instances/${id(fd)}/complement`,
    { note: text(fd, 'note') },
    `/fluxos/${id(fd)}?ok=complementado`,
  );
}

export async function suspendInstance(_p: FormState, fd: FormData) {
  return post(
    fd,
    `/v1/workflow-instances/${id(fd)}/suspend`,
    { reason: text(fd, 'reason') },
    `/fluxos/${id(fd)}?ok=suspenso`,
  );
}

export async function resumeInstance(_p: FormState, fd: FormData) {
  return post(
    fd,
    `/v1/workflow-instances/${id(fd)}/resume`,
    { reason: text(fd, 'reason') },
    `/fluxos/${id(fd)}?ok=retomado`,
  );
}

export async function cancelInstance(_p: FormState, fd: FormData) {
  return post(
    fd,
    `/v1/workflow-instances/${id(fd)}/cancel`,
    { reason: text(fd, 'reason') },
    `/fluxos/${id(fd)}?ok=cancelado`,
  );
}

// ------------------------------------------------------------------ modelos (construtor)

export async function createDefinition(_p: FormState, fd: FormData): Promise<FormState> {
  let created: { id: string };
  try {
    created = await api<{ id: string }>('/v1/workflow-definitions', {
      method: 'POST',
      body: JSON.stringify({
        code: text(fd, 'code'),
        name: text(fd, 'name'),
        description: orNull(fd, 'description'),
        subject: text(fd, 'subject'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/fluxos');
  redirect(`/fluxos/modelos/${created.id}?ok=criado`);
}

export async function newDraft(_p: FormState, fd: FormData) {
  return post(
    fd,
    `/v1/workflow-definitions/${id(fd)}/drafts`,
    {},
    `/fluxos/modelos/${id(fd)}?ok=rascunho`,
  );
}

/** Grava as etapas do rascunho (a tela manda a lista inteira, já validada no servidor). */
export async function saveStages(_p: FormState, fd: FormData): Promise<FormState> {
  let stages: unknown;
  try {
    stages = JSON.parse(text(fd, 'stages'));
  } catch {
    return { message: 'Etapas inválidas.' };
  }
  try {
    await api(`/v1/workflow-definition-versions/${id(fd, 'versionId')}/stages`, {
      method: 'PUT',
      body: JSON.stringify({ stages, notes: orNull(fd, 'notes') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/fluxos/modelos/${id(fd)}`);
  redirect(`/fluxos/modelos/${id(fd)}?ok=etapas`);
}

export async function publishVersion(_p: FormState, fd: FormData) {
  return post(
    fd,
    `/v1/workflow-definition-versions/${id(fd, 'versionId')}/publish`,
    {},
    `/fluxos/modelos/${id(fd)}?ok=publicado`,
  );
}
