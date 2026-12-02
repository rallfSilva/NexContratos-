'use client';

import { Icon } from '@nexmind/ui';
import { useEffect, useRef } from 'react';

/**
 * Campo de busca global do cabeçalho. Envia para /busca (GET), então funciona sem JavaScript.
 * Atalho: Ctrl+K (ou ⌘K) ou "/" fora de um campo de texto.
 */
export function GlobalSearch({
  defaultValue = '',
  id = 'busca-global',
  shortcut = true,
}: {
  defaultValue?: string;
  id?: string;
  shortcut?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!shortcut) return;
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcut]);

  return (
    <form action="/busca" method="get" role="search" className="relative w-full max-w-xs">
      <label htmlFor={id} className="sr-only">
        Buscar no NexContratos
      </label>
      <Icon
        name="search"
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-subtle"
      />
      <input
        ref={ref}
        id={id}
        name="q"
        type="search"
        minLength={2}
        maxLength={100}
        defaultValue={defaultValue}
        placeholder="Buscar…"
        aria-keyshortcuts="Control+K"
        className="h-10 w-full rounded-lg border border-line bg-surface-muted pr-14 pl-10 text-sm text-fg placeholder:text-fg-subtle focus:bg-surface"
      />
      <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded border border-line px-1.5 text-[10px] text-fg-subtle md:block">
        Ctrl K
      </kbd>
    </form>
  );
}
