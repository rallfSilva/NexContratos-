'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const enc = encodeURIComponent;

const goTemplate = (id: string, ok: string): never => {
  revalidatePath(`/fiscalizacao/roteiros/${id}`);
  revalidatePath('/fiscalizacao/roteiros');
  redirect(`/fiscalizacao/roteiros/${id}?ok=${ok}`);
};

const objectTypes = (fd: FormData) => fd.getAll('objectTypes').filter((v) => typeof v === 'string');

export async function createTemplate(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/checklist-templates', {
      method: 'POST',
      body: JSON.stringify({
        name: text(fd, 'name'),
        description: orNull(fd, 'description'),
        objectTypes: objectTypes(fd),
        items: [],
      }),
    }));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goTemplate(id, 'criado');
}

export async function updateTemplate(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/checklist-templates/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: text(fd, 'name'),
        description: orNull(fd, 'description'),
        objectTypes: objectTypes(fd),
        active: fd.get('active') === 'on',
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goTemplate(id, 'salvo');
}

export async function duplicateTemplate(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>(
      `/v1/checklist-templates/${enc(text(fd, 'id'))}/duplicate`,
      { method: 'POST', body: JSON.stringify({ name: text(fd, 'name') }) },
    ));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goTemplate(id, 'duplicado');
}

/** Nova versão em rascunho (copia as perguntas da publicada) ou publicação do rascunho. */
export async function templateStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op');
  try {
    if (op === 'version') {
      await api(`/v1/checklist-templates/${enc(id)}/versions`, {
        method: 'POST',
        body: JSON.stringify({ changeNotes: orNull(fd, 'reason') }),
      });
    } else if (op === 'publish') {
      await api(`/v1/checklist-template-versions/${enc(text(fd, 'versionId'))}/publish`, {
        method: 'POST',
        body: '{}',
      });
    } else {
      return { message: 'Operação desconhecida.' };
    }
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goTemplate(id, op === 'version' ? 'nova-versao' : 'publicado');
}

/** Grava todas as perguntas do rascunho, na ordem da tela (JSON montado no navegador). */
export async function saveItems(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  let items: unknown;
  try {
    items = JSON.parse(text(fd, 'items'));
  } catch {
    return { message: 'Não foi possível ler as perguntas. Recarregue a página.' };
  }
  try {
    await api(`/v1/checklist-template-versions/${enc(text(fd, 'versionId'))}/items`, {
      method: 'PUT',
      body: JSON.stringify({ items }),
    });
  } catch (error) {
    const state = stateFromError(error, {});
    // Erros chegam como items.3.question: mostra a pergunta com problema.
    const p = (error as { problem?: { errors?: { field: string; message: string }[] } }).problem;
    const first = p?.errors?.[0];
    const n = first ? /^items\.(\d+)/.exec(first.field)?.[1] : undefined;
    return {
      message: first
        ? `${n !== undefined ? `Pergunta ${Number(n) + 1}: ` : ''}${first.message}`
        : state.message,
    };
  }
  return goTemplate(id, 'perguntas');
}
