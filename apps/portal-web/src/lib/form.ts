import { ApiError } from '@nexmind/web-auth';

/** Resultado de uma ação de formulário: mensagem geral, erros por campo e o que foi digitado. */
export interface FormState {
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
}

export function formValues(fd: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [k, v] of fd.entries()) {
    if (typeof v === 'string' && !k.startsWith('$')) values[k] = v;
  }
  return values;
}

/** Traduz o problema da API em estado de formulário (os outros erros seguem adiante). */
export function stateFromError(error: unknown, values: Record<string, string>): FormState {
  if (!(error instanceof ApiError)) throw error;
  const p = error.problem as typeof error.problem & {
    errors?: { field: string; message: string }[];
  };
  const fieldErrors: Record<string, string> = {};
  for (const e of p.errors ?? []) fieldErrors[e.field.split('.').at(-1) ?? e.field] ??= e.message;
  const message =
    error.slug === 'validation'
      ? 'Revise os campos destacados.'
      : (p.detail ?? p.title ?? 'Não foi possível enviar.');
  return { message, fieldErrors, values };
}

/** Monta o multipart da API: `dados` em JSON e os arquivos escolhidos em `arquivos`. */
export function multipart(fd: FormData, data: Record<string, unknown>): FormData {
  const out = new FormData();
  out.set('dados', JSON.stringify(data));
  for (const f of fd.getAll('arquivos')) {
    if (f instanceof File && f.size > 0) out.append('arquivos', f, f.name);
  }
  return out;
}
