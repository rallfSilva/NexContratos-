'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { checked, orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const enc = encodeURIComponent;

const done = (ok: string): never => {
  revalidatePath('/atas/configuracoes');
  redirect(`/atas/configuracoes?ok=${ok}`);
};

export async function createAgency(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/external-agencies', {
      method: 'POST',
      body: JSON.stringify({
        name: text(fd, 'name'),
        cnpj: text(fd, 'cnpj'),
        sphere: text(fd, 'sphere'),
        uf: orNull(fd, 'uf')?.toUpperCase() ?? null,
        city: orNull(fd, 'city'),
        unitCode: orNull(fd, 'unitCode'),
        email: orNull(fd, 'email'),
        phone: orNull(fd, 'phone'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done('orgao');
}

export async function toggleAgency(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api(`/v1/external-agencies/${enc(text(fd, 'id'))}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: text(fd, 'active') === 'true' }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done('orgao-situacao');
}

const percentOrNull = (fd: FormData, k: string) => orNull(fd, k)?.replace(',', '.') ?? null;

export async function createRule(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/price-registration-rules', {
      method: 'POST',
      body: JSON.stringify({
        code: text(fd, 'code'),
        name: text(fd, 'name'),
        regulation: orNull(fd, 'regulation'),
        legalBasis: text(fd, 'legalBasis'),
        validFrom: text(fd, 'validFrom'),
        validTo: orNull(fd, 'validTo'),
        perAgencyLimitPct: percentOrNull(fd, 'perAgencyLimitPct'),
        totalLimitMultiple: percentOrNull(fd, 'totalLimitMultiple'),
        accessionContractDays: orNull(fd, 'accessionContractDays'),
        renewsQuantitiesOnExtension: checked(fd, 'renewsQuantitiesOnExtension'),
        federalBlockedFromSubnational: checked(fd, 'federalBlockedFromSubnational'),
        municipalRequiresBidding: checked(fd, 'municipalRequiresBidding'),
        additionsConsumeBalance: checked(fd, 'additionsConsumeBalance'),
        exceptions: orNull(fd, 'exceptions'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done('regra');
}

export async function toggleRule(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api(`/v1/price-registration-rules/${enc(text(fd, 'id'))}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: text(fd, 'active') === 'true', reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done('regra-situacao');
}
