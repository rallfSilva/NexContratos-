import 'server-only';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ApiError } from './api';

export function field(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Envia para a API e volta para `back` com `?ok=` ou `?erro=` (mensagem da API). Usado pelas
 * ações de formulário do painel.
 */
export async function submit(
  back: string,
  path: string,
  body: object,
  ok: string,
  method: 'POST' | 'PATCH' | 'PUT' = 'POST',
): Promise<never> {
  try {
    await api(path, { method, body: JSON.stringify(body) });
  } catch (error) {
    const message =
      error instanceof ApiError
        ? (error.problem.detail ?? error.problem.title ?? 'Não foi possível concluir.')
        : 'Não foi possível concluir.';
    const sep = back.includes('?') ? '&' : '?';
    redirect(`${back}${sep}erro=${encodeURIComponent(message)}`);
  }
  revalidatePath(back.split('?')[0]!);
  const sep = back.includes('?') ? '&' : '?';
  redirect(`${back}${sep}ok=${ok}`);
}

/** Valor em reais digitado no formulário ("1.234,56") em centavos; vazio vira nulo. */
export function cents(fd: FormData, name: string): number | null {
  const raw = field(fd, name)
    .replace(/[R$\s.]/g, '')
    .replace(',', '.');
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n * 100) : Number.NaN;
}

/** Número inteiro opcional; vazio vira nulo. */
export function int(fd: FormData, name: string): number | null {
  const raw = field(fd, name);
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) ? n : Number.NaN;
}
