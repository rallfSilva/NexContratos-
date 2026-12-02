import Link from 'next/link';
import type {
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { cn } from './cn';
import { Card } from './components';
import { Icon, type IconName } from './icons';

/* ----------------------------------------------------------- Formulários */
const CONTROL =
  'block w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg placeholder:text-fg-subtle disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-critical-line';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(CONTROL, 'h-10', className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(CONTROL, 'min-h-24', className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(CONTROL, 'h-10 pr-8', className)} {...props}>
      {children}
    </select>
  );
}

/**
 * Seletor de data nativo (type="date"): teclado, leitor de tela e teclado móvel funcionam
 * sem biblioteca. Valor sempre em ISO (AAAA-MM-DD).
 */
export function DatePicker({
  className,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <input type="date" className={cn(CONTROL, 'h-10 tabular-nums', className)} {...props} />;
}

export function SearchInput({
  className,
  label = 'Buscar',
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label?: string }) {
  return (
    <div className={cn('relative', className)}>
      <Icon
        name="search"
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-subtle"
      />
      <input
        type="search"
        aria-label={label}
        className={cn(CONTROL, 'h-10 pl-10')}
        placeholder={label}
        {...props}
      />
    </div>
  );
}

/* --------------------------------------------------------------- Estados */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-md bg-surface-muted', className)}
      {...props}
    />
  );
}

export function LoadingState({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3 p-6">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
    </div>
  );
}

export function ErrorState({
  title = 'Não foi possível carregar',
  description,
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div role="alert" className="px-6 py-10 text-center">
      <Icon name="alert" size={28} className="mx-auto text-warn-fg" />
      <p className="mt-2 font-medium text-fg">{title}</p>
      {description ? <p className="mt-1 text-sm text-fg-muted">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** Página de módulo ainda não construído: nunca simula funcionalidade. */
export function ModulePlaceholder({ title, description }: { title: string; description?: string }) {
  return (
    <Card className="mx-auto max-w-xl p-10 text-center">
      <Icon name="tasks" size={32} className="mx-auto text-heading" />
      <h2 className="mt-3 text-lg font-semibold text-heading">{title}</h2>
      <p className="mt-2 text-sm text-fg-muted">
        {description ??
          'Este módulo está em desenvolvimento e será liberado em uma próxima fase. Nenhum dado é exibido até que ele exista.'}
      </p>
    </Card>
  );
}

/* ------------------------------------------------------------ Navegação */
export interface Crumb {
  label: string;
  href?: string;
}

export function Breadcrumb({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Você está em">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-fg-muted">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${c.label}-${i}`} className="flex items-center gap-1">
              {c.href && !last ? (
                <Link href={c.href} className="hover:text-heading hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={last ? 'text-fg' : ''}>
                  {c.label}
                </span>
              )}
              {last ? null : <Icon name="chevron-right" size={14} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function Pagination({
  page,
  pageCount,
  hrefFor,
}: {
  page: number;
  pageCount: number;
  hrefFor: (page: number) => string;
}) {
  if (pageCount <= 1) return null;
  const link =
    'inline-flex h-9 min-w-9 items-center justify-center rounded-lg border border-line px-3 text-sm';
  return (
    <nav aria-label="Paginação" className="flex items-center justify-between gap-3 text-sm">
      <p className="text-fg-muted" aria-live="polite">
        Página {page} de {pageCount}
      </p>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={hrefFor(page - 1)} className={cn(link, 'text-heading hover:bg-hover')}>
            <Icon name="chevron-left" size={16} />
            Anterior
          </Link>
        ) : null}
        {page < pageCount ? (
          <Link href={hrefFor(page + 1)} className={cn(link, 'text-heading hover:bg-hover')}>
            Próxima
            <Icon name="chevron-right" size={16} />
          </Link>
        ) : null}
      </div>
    </nav>
  );
}

/* --------------------------------------------------------------- Cartões */
export function StatCard({
  label,
  value,
  hint,
  icon,
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: IconName;
  href?: string;
}) {
  const body = (
    <Card
      className={cn('p-5', href ? 'transition-colors hover:border-primary hover:bg-hover/40' : '')}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-fg-muted">{label}</p>
        {icon ? <Icon name={icon} className="text-heading" /> : null}
      </div>
      <p className="mt-1 text-3xl font-semibold tabular-nums text-heading">{value}</p>
      {hint ? <p className="mt-1 text-xs text-fg-subtle">{hint}</p> : null}
    </Card>
  );
  return href ? (
    <Link href={href} className="block rounded-xl">
      {body}
    </Link>
  ) : (
    body
  );
}

export function NotificationItem({
  title,
  body,
  timestamp,
  read,
  href,
  action,
}: {
  title: string;
  body?: string | null;
  timestamp: string;
  read: boolean;
  href?: string;
  action?: ReactNode;
}) {
  const heading = (
    <span className={cn('text-sm', read ? 'text-fg-muted' : 'font-semibold text-fg')}>{title}</span>
  );
  return (
    <li className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0">
      <span
        aria-hidden="true"
        className={cn(
          'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full',
          read ? 'bg-transparent' : 'bg-primary',
        )}
      />
      <div className="min-w-0 flex-1">
        {href ? (
          <Link href={href} className="hover:underline">
            {heading}
          </Link>
        ) : (
          heading
        )}
        {read ? null : <span className="sr-only"> (não lida)</span>}
        {body ? <p className="mt-0.5 text-sm text-fg-muted">{body}</p> : null}
        <time className="mt-1 block text-xs text-fg-subtle">{timestamp}</time>
      </div>
      {action}
    </li>
  );
}
