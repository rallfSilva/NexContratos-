import { ApiError } from '@nexmind/web-auth';

/** Resultado de uma ação de formulário: mensagem geral, erros por campo e o que foi digitado. */
export interface FormState {
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
}

/** Valores digitados, para o formulário não se perder quando a API recusa. */
export function formValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [k, v] of formData.entries()) {
    if (typeof v === 'string' && !k.startsWith('$')) values[k] = v;
  }
  return values;
}

/** Traduz o problema da API (RFC 7807) em estado de formulário. */
export function stateFromError(error: unknown, values: Record<string, string>): FormState {
  if (!(error instanceof ApiError)) throw error;
  const p = error.problem as typeof error.problem & {
    errors?: { field: string; message: string }[];
  };
  const fieldErrors: Record<string, string> = {};
  for (const e of p.errors ?? []) fieldErrors[e.field.split('.')[0] ?? e.field] ??= e.message;
  const message =
    error.slug === 'validation'
      ? 'Revise os campos destacados.'
      : (p.detail ?? p.title ?? 'Não foi possível salvar.');
  return { message, fieldErrors, values };
}
