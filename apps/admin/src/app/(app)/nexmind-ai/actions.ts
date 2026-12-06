'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ApiError } from '@/lib/api';

const BASE = '/nexmind-ai';

function field(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === 'string' ? v.trim() : '';
}

/** "5,40" → 5.4; texto inválido vira NaN e a API recusa com a mensagem do campo. */
function decimal(fd: FormData, name: string): number {
  return Number(field(fd, name).replace(/\./g, '').replace(',', '.'));
}

async function post(path: string, body: object, ok: string): Promise<never> {
  try {
    await api(path, { method: 'POST', body: JSON.stringify(body) });
  } catch (error) {
    const message =
      error instanceof ApiError
        ? (error.problem.detail ?? error.problem.title ?? 'Não foi possível concluir.')
        : 'Não foi possível concluir.';
    redirect(`${BASE}?erro=${encodeURIComponent(message)}`);
  }
  revalidatePath(BASE);
  redirect(`${BASE}?ok=${ok}`);
}

/** Suspende o NexMind AI de um cliente (emergência), com motivo. */
export async function blockTenant(fd: FormData): Promise<void> {
  const tenantId = encodeURIComponent(field(fd, 'tenantId'));
  await post(`/v1/platform/ai/${tenantId}/block`, { reason: field(fd, 'reason') }, 'bloqueado');
}

export async function unblockTenant(fd: FormData): Promise<void> {
  const tenantId = encodeURIComponent(field(fd, 'tenantId'));
  await post(`/v1/platform/ai/${tenantId}/unblock`, {}, 'liberado');
}

/** Novo preço de modelo, válido a partir da data (o histórico nunca é editado). */
export async function addPrice(fd: FormData): Promise<void> {
  await post(
    '/v1/platform/ai/prices',
    {
      provider: field(fd, 'provider'),
      model: field(fd, 'model'),
      currency: field(fd, 'currency') || 'USD',
      inputPerMTok: decimal(fd, 'inputPerMTok'),
      outputPerMTok: decimal(fd, 'outputPerMTok'),
      cacheReadPerMTok: decimal(fd, 'cacheReadPerMTok') || 0,
      cacheWritePerMTok: decimal(fd, 'cacheWritePerMTok') || 0,
      validFrom: field(fd, 'validFrom'),
      notes: field(fd, 'notes') || undefined,
    },
    'preco',
  );
}

export async function addExchangeRate(fd: FormData): Promise<void> {
  await post(
    '/v1/platform/ai/exchange-rates',
    {
      currency: field(fd, 'currency'),
      validFrom: field(fd, 'validFrom'),
      rateBrl: decimal(fd, 'rateBrl'),
    },
    'cambio',
  );
}
