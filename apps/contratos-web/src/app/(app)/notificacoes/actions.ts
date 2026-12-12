'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Volta para a mesma lista (mantém os filtros), aceitando só a própria rota. */
function back(formData: FormData): string {
  const ret = String(formData.get('return') ?? '');
  return ret.startsWith('/notificacoes') ? ret : '/notificacoes';
}

export async function markRead(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (UUID.test(id)) await api(`/v1/notifications/${id}/read`, { method: 'PATCH' });
  revalidatePath('/', 'layout');
  redirect(back(formData));
}

/** Marca como lida e abre o registro relacionado (somente caminhos internos). */
export async function openNotification(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const href = String(formData.get('href') ?? '');
  if (UUID.test(id)) await api(`/v1/notifications/${id}/read`, { method: 'PATCH' });
  revalidatePath('/', 'layout');
  redirect(href.startsWith('/') && !href.startsWith('//') ? href : back(formData));
}

export async function markAllRead(formData: FormData): Promise<void> {
  await api('/v1/notifications/read-all', { method: 'POST' });
  revalidatePath('/', 'layout');
  redirect(back(formData));
}

/** Preferências de e-mail por categoria (fase 13, entrega 6). */
export async function savePreferences(formData: FormData): Promise<void> {
  const categories = formData.getAll('category').map(String);
  const on = new Set(formData.getAll('email').map(String));
  await api('/v1/notifications/preferences', {
    method: 'PUT',
    body: JSON.stringify({
      items: categories.map((category) => ({ category, email: on.has(category) })),
    }),
  });
  revalidatePath('/notificacoes');
  redirect('/notificacoes?ok=preferencias#preferencias');
}
