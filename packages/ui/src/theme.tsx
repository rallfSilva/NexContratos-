'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { cn } from './cn';
import { Icon } from './icons';

export type ThemePreference = 'light' | 'dark' | 'system';
export const THEME_COOKIE = 'nx-theme';

/**
 * Script executado antes da pintura (colocar no <head>) para aplicar a classe `dark` sem piscar.
 * Lê a preferência do cookie; sem cookie, segue o sistema.
 */
export const themeInitScript = `(function(){try{var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=(light|dark|system)/);var p=m?m[1]:'system';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;

function readPreference(): ThemePreference {
  const m = document.cookie.match(new RegExp(`(?:^|; )${THEME_COOKIE}=(light|dark|system)`));
  return (m?.[1] as ThemePreference | undefined) ?? 'system';
}

const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function apply(pref: ThemePreference) {
  const dark =
    pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.cookie = `${THEME_COOKIE}=${pref}; path=/; max-age=31536000; samesite=lax`;
  listeners.forEach((l) => l());
}

const OPTIONS = [
  { value: 'light', label: 'Claro', icon: 'sun' },
  { value: 'dark', label: 'Escuro', icon: 'moon' },
  { value: 'system', label: 'Sistema', icon: 'monitor' },
] as const;

/** Alternância de tema com três estados, acessível por teclado. */
export function ThemeToggle({ className }: { className?: string }) {
  // Lê o cookie no navegador; no servidor assume "system" (a classe real já veio do script inicial).
  const pref = useSyncExternalStore(subscribe, readPreference, () => 'system' as ThemePreference);

  useEffect(() => {
    if (pref !== 'system') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => apply('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [pref]);

  return (
    <div
      role="radiogroup"
      aria-label="Tema da interface"
      className={cn('inline-flex rounded-lg border border-line bg-surface p-0.5', className)}
    >
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={pref === o.value}
          aria-label={o.label}
          title={o.label}
          onClick={() => {
            apply(o.value);
          }}
          className={cn(
            'inline-flex h-8 w-8 items-center justify-center rounded-md text-fg-muted transition-colors',
            pref === o.value ? 'bg-hover text-heading' : 'hover:bg-surface-muted',
          )}
        >
          <Icon name={o.icon} />
        </button>
      ))}
    </div>
  );
}
