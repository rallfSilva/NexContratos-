'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ApiError } from '@/lib/api';

const BASE = '/integracoes';

function field(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === 'string' ? v.trim() : '';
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

/** Libera produção do PNCP para o cliente, com a evidência dos testes em treinamento. */
export async function enableProduction(fd: FormData): Promise<void> {
  const tenantId = encodeURIComponent(field(fd, 'tenantId'));
  await post(
    `/v1/platform/integrations/pncp/${tenantId}/production`,
    { evidence: field(fd, 'evidence') },
    'liberada',
  );
}

/** Retira a liberação de produção (o cliente volta para treinamento). */
export async function revokeProduction(fd: FormData): Promise<void> {
  const tenantId = encodeURIComponent(field(fd, 'tenantId'));
  await post(
    `/v1/platform/integrations/pncp/${tenantId}/production/revoke`,
    { reason: field(fd, 'reason') },
    'revogada',
  );
}
