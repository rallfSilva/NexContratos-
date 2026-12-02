import type { ReactNode } from 'react';

/** Rótulo, ajuda e erro ligados ao campo por id (leitores de tela anunciam o erro). */
export function FormField({
  label,
  name,
  error,
  hint,
  required,
  children,
  className,
}: {
  label: string;
  name: string;
  error?: string | undefined;
  hint?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ?? 'space-y-1.5'}>
      <label htmlFor={name} className="block text-sm font-medium text-fg">
        {label}
        {required ? <span className="text-critical-fg"> *</span> : null}
      </label>
      {children}
      {hint && !error ? <p className="text-xs text-fg-subtle">{hint}</p> : null}
      {error ? (
        <p id={`${name}-erro`} className="text-xs font-medium text-critical-fg" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Mensagem geral do formulário (sucesso ou falha). */
export function FormMessage({ message }: { message?: string | undefined }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-critical-line bg-critical-soft px-3 py-2 text-sm text-critical-fg"
    >
      {message}
    </p>
  );
}

/** Atributos de acessibilidade para um campo com erro. */
export const invalid = (name: string, error?: string) =>
  error ? { 'aria-invalid': true as const, 'aria-describedby': `${name}-erro` } : {};
