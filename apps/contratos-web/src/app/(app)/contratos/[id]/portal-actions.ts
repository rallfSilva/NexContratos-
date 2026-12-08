'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};
const orNull = (v: string) => (v === '' ? null : v);

const back = (contractId: string, ok: string): never => {
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?aba=portal&ok=${ok}`);
};

/** Convida o contato do fornecedor para o portal (o Keycloak envia o e-mail de ativação). */
export async function invitePortalContact(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  let sent = false;
  try {
    const res = await api<{ activationSent: boolean }>('/v1/portal-accounts', {
      method: 'POST',
      body: JSON.stringify({ contactId: text(fd, 'contactId') }),
    });
    sent = res.activationSent;
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return back(contractId, sent ? 'portal_convite' : 'portal_conta_existente');
}

export async function grantPortalAccess(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/contracts/${encodeURIComponent(contractId)}/portal-grants`, {
      method: 'POST',
      body: JSON.stringify({
        accountId: text(fd, 'accountId'),
        profile: text(fd, 'profile'),
        validUntil: orNull(text(fd, 'validUntil')),
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return back(contractId, 'portal_concedido');
}

export async function updatePortalGrant(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/portal-grants/${encodeURIComponent(text(fd, 'id'))}`, {
      method: 'PATCH',
      body: JSON.stringify({
        profile: text(fd, 'profile'),
        validUntil: orNull(text(fd, 'validUntil')),
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return back(contractId, 'portal_alterado');
}

export async function revokePortalGrant(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/portal-grants/${encodeURIComponent(text(fd, 'id'))}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return back(contractId, 'portal_revogado');
}

/** "Disponibilizar à contratada": o registro passa a aparecer no portal (quem e quando ficam). */
export async function sharePortalRecord(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/contracts/${encodeURIComponent(contractId)}/portal-shares`, {
      method: 'POST',
      body: JSON.stringify({
        resourceType: text(fd, 'resourceType'),
        resourceId: text(fd, 'resourceId'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return back(contractId, 'portal_disponibilizado');
}

export async function unsharePortalRecord(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/portal-shares/${encodeURIComponent(text(fd, 'id'))}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return back(contractId, 'portal_desfeito');
}
