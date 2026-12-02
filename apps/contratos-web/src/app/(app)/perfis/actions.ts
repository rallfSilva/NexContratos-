'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

function body(fd: FormData) {
  return {
    name: text(fd, 'name'),
    description: text(fd, 'description'),
    permissions: [...new Set(fd.getAll('permissions').filter((p) => typeof p === 'string'))],
    reason: text(fd, 'reason'),
  };
}

/** Mantém as permissões marcadas quando a API recusa o formulário. */
function failed(error: unknown, fd: FormData): FormState {
  const state = stateFromError(error, formValues(fd));
  state.values = { ...state.values, permissions: body(fd).permissions.join(',') };
  return state;
}

export async function createRole(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/roles', {
      method: 'POST',
      body: JSON.stringify(body(fd)),
    }));
  } catch (error) {
    return failed(error, fd);
  }
  revalidatePath('/perfis');
  redirect(`/perfis/${id}?ok=criado`);
}

export async function updateRole(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const b = body(fd);
  try {
    await api(`/v1/roles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(fd.get('system') === 'true' ? { ...b, name: undefined } : b),
    });
  } catch (error) {
    return failed(error, fd);
  }
  revalidatePath('/perfis');
  redirect(`/perfis/${id}?ok=salvo`);
}

export async function archiveRole(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/roles/${encodeURIComponent(id)}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/perfis');
  redirect(`/perfis/${id}?ok=arquivado`);
}
