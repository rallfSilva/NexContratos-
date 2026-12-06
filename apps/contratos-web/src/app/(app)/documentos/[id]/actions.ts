'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const uuid = (v: string) =>
  /^[0-9a-f-]{36}$/i.test(v) ? v : '00000000-0000-0000-0000-000000000000';

async function run(fd: FormData, path: string, body: object, done: string): Promise<FormState> {
  const id = uuid(text(fd, 'id'));
  try {
    await api(path.replace(':id', id), { method: 'POST', body: JSON.stringify(body) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/documentos/${id}`);
  redirect(`/documentos/${id}?ok=${done}`);
}

export async function archiveDocument(_p: FormState, fd: FormData) {
  return run(fd, '/v1/documents/:id/archive', { reason: text(fd, 'reason') }, 'arquivado');
}

export async function unarchiveDocument(_p: FormState, fd: FormData) {
  return run(fd, '/v1/documents/:id/unarchive', { reason: text(fd, 'reason') }, 'reativado');
}

export async function processDocument(_p: FormState, fd: FormData) {
  return run(fd, '/v1/documents/:id/process', {}, 'processamento');
}

/** Restaurar cria versão nova com o arquivo da versão escolhida (só documentos avulsos). */
export async function restoreVersion(_p: FormState, fd: FormData): Promise<FormState> {
  let restored: { id: string };
  try {
    restored = await api<{ id: string }>(`/v1/documents/${uuid(text(fd, 'id'))}/restore`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/documentos');
  redirect(`/documentos/${restored.id}?aba=versoes&ok=restaurado`);
}

/** Envia o documento para análise pelo fluxo genérico (decisão D2). */
export async function startReview(_p: FormState, fd: FormData): Promise<FormState> {
  const id = uuid(text(fd, 'id'));
  let instance: { id: string };
  try {
    instance = await api<{ id: string }>('/v1/workflow-instances', {
      method: 'POST',
      body: JSON.stringify({
        definitionId: text(fd, 'definitionId'),
        title: text(fd, 'title'),
        documentId: id,
        notes: orNull(fd, 'notes'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/documentos/${id}`);
  redirect(`/fluxos/${instance.id}?ok=iniciado`);
}

export async function reviewField(_p: FormState, fd: FormData): Promise<FormState> {
  const id = uuid(text(fd, 'id'));
  const action = text(fd, 'action');
  try {
    await api(`/v1/document-fields/${uuid(text(fd, 'fieldId'))}`, {
      method: 'PATCH',
      body: JSON.stringify(
        action === 'corrigir'
          ? { action, value: text(fd, 'value') }
          : action === 'descartar'
            ? { action, reason: orNull(fd, 'reason') }
            : { action: 'confirmar' },
      ),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/documentos/${id}`);
  redirect(`/documentos/${id}?aba=processamento&ok=campo`);
}
