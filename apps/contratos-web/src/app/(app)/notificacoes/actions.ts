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
