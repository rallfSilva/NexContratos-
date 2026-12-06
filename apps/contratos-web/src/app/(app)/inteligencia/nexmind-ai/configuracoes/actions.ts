'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const BASE = '/inteligencia/nexmind-ai/configuracoes';

async function send(
  fd: FormData,
  method: 'POST' | 'PUT',
  path: string,
  body: object,
  ok: string,
): Promise<FormState> {
  try {
    await api(path, { method, body: JSON.stringify(body) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(BASE);
  redirect(`${BASE}?ok=${ok}`);
}

/** Número em reais digitado com vírgula ("1.500,50"); vazio vira `fallback`. */
function brl(fd: FormData, key: string): number | null {
  const raw = text(fd, key).trim();
  if (!raw) return null;
  const n = Number(raw.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

export async function saveAiSettings(_p: FormState, fd: FormData): Promise<FormState> {
  return send(
    fd,
    'PUT',
    '/v1/ai/settings',
    {
      features: fd.getAll('features').map(String),
      monthlyBudgetBrl: brl(fd, 'monthlyBudgetBrl') ?? 0,
      perUserMonthlyBrl: brl(fd, 'perUserMonthlyBrl'),
      perUserPerMinute: Number(text(fd, 'perUserPerMinute') || 10),
      allowRestricted: text(fd, 'allowRestricted') === 'true',
      conversationRetentionDays: Number(text(fd, 'conversationRetentionDays') || 90),
    },
    'config',
  );
}

export async function acceptAiTerms(_p: FormState, fd: FormData): Promise<FormState> {
  if (fd.get('confirm') !== 'on') {
    return { message: 'Marque a confirmação de leitura para aceitar o termo.' };
  }
  return send(
    fd,
    'POST',
    '/v1/ai/settings/accept-terms',
    { version: text(fd, 'version'), confirm: true },
    'termo',
  );
}

export async function reindexDocuments(_p: FormState, fd: FormData): Promise<FormState> {
  return send(fd, 'POST', '/v1/ai/documents/reindex', { scope: text(fd, 'scope') }, 'reindexacao');
}
