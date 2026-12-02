'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { api, ApiError } from '@/lib/api';

/** Interpreta o texto digitado: true/false, números, JSON; senão, texto puro. */
function parseValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export async function updateSetting(formData: FormData): Promise<void> {
  const key = String(formData.get('key') ?? '');
  const value = parseValue(String(formData.get('value') ?? '').trim());
  const reason = String(formData.get('reason') ?? '').trim();

  try {
    await api(`/v1/settings/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify({ value, reason }),
    });
  } catch (error) {
    if (error instanceof ApiError) {
      const message =
        error.slug === 'validation'
          ? 'Informe o motivo com pelo menos 10 caracteres.'
          : error.problem.title;
      redirect(
        `/configuracoes?erro=${encodeURIComponent(message)}&chave=${encodeURIComponent(key)}`,
      );
    }
    throw error;
  }
  revalidatePath('/configuracoes');
  redirect(`/configuracoes?ok=${encodeURIComponent(key)}`);
}
