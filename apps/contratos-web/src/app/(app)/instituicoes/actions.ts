'use server';

import type { OrganizationInput } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text, texts } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const FIELDS = [
  'name',
  'legalName',
  'kind',
  'pncpUnitCode',
  'street',
  'streetNumber',
  'complement',
  'district',
  'postalCode',
  'city',
  'ibgeCode',
  'uf',
  'phone',
  'email',
  'legalRepresentative',
  'legalRepresentativeTitle',
] as const;

function body(fd: FormData) {
  return {
    ...texts(fd, FIELDS),
    kind: text(fd, 'kind') as OrganizationInput['kind'],
    power: orNull(fd, 'power') as OrganizationInput['power'],
  };
}

export async function createOrganization(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/organizations', {
      method: 'POST',
      body: JSON.stringify({ ...body(fd), cnpj: text(fd, 'cnpj') }),
    }));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/instituicoes');
  redirect(`/instituicoes/${id}?ok=criada`);
}

export async function updateOrganization(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/organizations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...body(fd), reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/instituicoes');
  redirect(`/instituicoes/${id}?ok=salva`);
}

export async function setOrganizationStatus(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const status = text(fd, 'status') === 'active' ? 'active' : 'inactive';
  try {
    await api(`/v1/organizations/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/instituicoes');
  redirect(`/instituicoes/${id}?ok=${status === 'active' ? 'reativada' : 'inativada'}`);
}
