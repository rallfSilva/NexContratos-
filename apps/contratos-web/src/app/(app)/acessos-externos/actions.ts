'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};

const OPS = {
  suspend: ['suspend', 'suspensa'],
  reactivate: ['reactivate', 'reativada'],
  revoke: ['revoke', 'revogada'],
} as const;

/** Suspende, reativa ou revoga a conta externa (com motivo; encerra as sessões no Keycloak). */
export async function portalAccountAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = OPS[text(fd, 'op') as keyof typeof OPS];
  if (!op) return { message: 'Ação inválida.' };
  let ended = true;
  try {
    const res = await api<{ sessionsEnded: boolean }>(
      `/v1/portal-accounts/${encodeURIComponent(id)}/${op[0]}`,
      { method: 'POST', body: JSON.stringify({ reason: text(fd, 'reason') }) },
    );
    ended = res.sessionsEnded;
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/acessos-externos');
  redirect(
    `/acessos-externos/${id}?ok=${op[1]}${op[0] !== 'reactivate' && !ended ? '&sessoes=0' : ''}`,
  );
}

export async function resendPortalInvite(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/portal-accounts/${encodeURIComponent(id)}/resend-invite`, { method: 'POST' });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  redirect(`/acessos-externos/${id}?ok=convite`);
}

const flag = (fd: FormData, k: string) => fd.get(k) === 'on';
const int = (fd: FormData, k: string) => {
  const n = Number.parseInt(text(fd, k), 10);
  return Number.isFinite(n) ? n : Number.NaN;
};

export async function savePortalSettings(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/portal-settings', {
      method: 'PUT',
      body: JSON.stringify({
        settings: {
          showValue: flag(fd, 'showValue'),
          showUnit: flag(fd, 'showUnit'),
          showManager: flag(fd, 'showManager'),
          showInspectors: flag(fd, 'showInspectors'),
          daysAfterEnd: int(fd, 'daysAfterEnd'),
          warningDays: int(fd, 'warningDays'),
        },
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    const state = stateFromError(error, formValues(fd));
    // Os erros vêm como "settings.daysAfterEnd": o campo é o último pedaço.
    const errors = (error as { problem?: { errors?: { field: string; message: string }[] } })
      .problem?.errors;
    for (const e of errors ?? []) {
      const field = e.field.split('.').at(-1);
      if (field) (state.fieldErrors ??= {})[field] ??= e.message;
    }
    return state;
  }
  revalidatePath('/acessos-externos/configuracao');
  redirect('/acessos-externos/configuracao?ok=1');
}
