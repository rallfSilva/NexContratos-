'use server';

import type { InviteInput, InviteResult, RoleGrantInput } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { checked, orNull, text, texts } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const path = (id: string) => `/v1/users/${encodeURIComponent(id)}`;

/** Lê um perfil do formulário. O alcance vem como `""`, `org:<id>` ou `unit:<id>`. */
function grantFrom(fd: FormData, prefix = ''): RoleGrantInput {
  const scope = text(fd, `${prefix}scope`);
  const [kind, id] = scope.split(':');
  return {
    roleId: text(fd, `${prefix}roleId`),
    organizationId: kind === 'org' ? (id ?? null) : null,
    organizationalUnitId: kind === 'unit' ? (id ?? null) : null,
    includeSubunits: kind === 'unit' ? checked(fd, `${prefix}includeSubunits`) : true,
    validUntil: orNull(fd, `${prefix}validUntil`),
  };
}

/** Erros dos perfis chegam como `roles.0.roleId`; o formulário mostra no campo da linha. */
function inviteState(error: unknown, fd: FormData): FormState {
  const state = stateFromError(error, formValues(fd));
  const p = (error as { problem?: { errors?: { field: string; message: string }[] } }).problem;
  for (const e of p?.errors ?? []) {
    const m = /^roles\.(\d+)\.(\w+)/.exec(e.field);
    if (m) state.fieldErrors = { ...state.fieldErrors, [`g${m[1]}.${m[2]}`]: e.message };
  }
  return state;
}

export async function inviteUser(_prev: FormState, fd: FormData): Promise<FormState> {
  const rows = text(fd, 'rows')
    .split(',')
    .filter((r) => /^\d+$/.test(r));
  const body: InviteInput = {
    ...texts(fd, ['email', 'fullName', 'cpf', 'phone', 'jobTitle', 'registrationNumber'] as const),
    organizationalUnitId: orNull(fd, 'organizationalUnitId'),
    validUntil: orNull(fd, 'validUntil'),
    roles: rows.map((r) => grantFrom(fd, `g${r}.`)),
  };
  let result: InviteResult;
  try {
    result = await api<InviteResult>('/v1/users/invite', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    return inviteState(error, fd);
  }
  revalidatePath('/usuarios');
  redirect(`/usuarios/${result.membershipId}?ok=convite-${result.delivery}`);
}

export async function updateUser(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(path(id), {
      method: 'PATCH',
      body: JSON.stringify({
        ...texts(fd, ['fullName', 'phone', 'jobTitle', 'registrationNumber'] as const),
        ...(fd.has('cpf') ? { cpf: text(fd, 'cpf') } : {}),
        organizationalUnitId: orNull(fd, 'organizationalUnitId'),
        validUntil: orNull(fd, 'validUntil'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/usuarios/${id}`);
  redirect(`/usuarios/${id}?ok=salvo`);
}

const STATUS_OK: Record<string, string> = {
  active: 'reativado',
  suspended: 'suspenso',
  revoked: 'desligado',
};

export async function setUserStatus(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const status = text(fd, 'status');
  try {
    await api(`${path(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/usuarios');
  redirect(`/usuarios/${id}?ok=${STATUS_OK[status] ?? 'salvo'}`);
}

export async function resendInvite(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`${path(id)}/resend-invite`, { method: 'POST' });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect(`/usuarios/${id}?ok=convite-reenviado`);
}

export async function grantRole(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`${path(id)}/roles`, {
      method: 'POST',
      body: JSON.stringify({ grant: grantFrom(fd), reason: text(fd, 'reason') }),
    });
  } catch (error) {
    const state = stateFromError(error, formValues(fd));
    const p = (error as { problem?: { errors?: { field: string; message: string }[] } }).problem;
    for (const e of p?.errors ?? []) {
      const m = /^grant\.(\w+)/.exec(e.field);
      if (m) state.fieldErrors = { ...state.fieldErrors, [m[1]!]: e.message };
    }
    return state;
  }
  revalidatePath(`/usuarios/${id}`);
  redirect(`/usuarios/${id}?ok=perfil-atribuido`);
}

export async function revokeGrant(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`${path(id)}/roles/${encodeURIComponent(text(fd, 'grantId'))}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/usuarios/${id}`);
  redirect(`/usuarios/${id}?ok=perfil-retirado`);
}
