'use server';

import type { NotificationPreferences } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form';

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};
/** Só caminhos do próprio portal. */
const safeHref = (v: string) =>
  v.startsWith('/') && !v.startsWith('//') && !v.includes('\\') ? v : '/avisos';

/** Abre o aviso: marca como lido e leva ao registro. */
export async function openNotice(fd: FormData): Promise<void> {
  const id = text(fd, 'id');
  if (/^[0-9a-f-]{36}$/i.test(id)) {
    await api(`/v1/portal/notifications/${id}/read`, { method: 'POST' }).catch(() => undefined);
  }
  revalidatePath('/', 'layout');
  redirect(safeHref(text(fd, 'href')));
}

export async function readAll(): Promise<void> {
  await api('/v1/portal/notifications/read-all', { method: 'POST' });
  revalidatePath('/', 'layout');
  redirect('/avisos?ok=lidos');
}

export async function savePreferences(_prev: FormState, fd: FormData): Promise<FormState> {
  const categories = fd.getAll('category').filter((v): v is string => typeof v === 'string');
  const on = new Set(fd.getAll('email').filter((v): v is string => typeof v === 'string'));
  try {
    await api<NotificationPreferences>('/v1/portal/notification-preferences', {
      method: 'PUT',
      body: JSON.stringify({
        items: categories.map((category) => ({ category, email: on.has(category) })),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/conta');
  redirect('/conta?ok=preferencias#avisos-email');
}
