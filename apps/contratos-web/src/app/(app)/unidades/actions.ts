'use server';

import type { UnitInput } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { checked, orNull, text, texts } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

function body(fd: FormData) {
  return {
    ...texts(fd, [
      'name',
      'acronym',
      'uasgCode',
      'siafiCode',
      'pncpUnitCode',
      'phone',
      'email',
    ] as const),
    kind: text(fd, 'kind') as UnitInput['kind'],
    parentId: orNull(fd, 'parentId'),
    isManagingUnit: checked(fd, 'isManagingUnit'),
  };
}

export async function createUnit(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/org-units', {
      method: 'POST',
      body: JSON.stringify({ ...body(fd), organizationId: text(fd, 'organizationId') }),
    }));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/unidades');
  redirect(`/unidades/${id}?ok=criada`);
}

export async function updateUnit(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/org-units/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body(fd)),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/unidades');
  redirect(`/unidades/${id}?ok=salva`);
}

export async function archiveOrRestoreUnit(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op') === 'restore' ? 'restore' : 'archive';
  try {
    await api(`/v1/org-units/${encodeURIComponent(id)}/${op}`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/unidades');
  redirect(`/unidades/${id}?ok=${op === 'restore' ? 'reativada' : 'arquivada'}`);
}
