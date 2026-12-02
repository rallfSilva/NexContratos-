'use client';

import { useState, type ReactNode } from 'react';

/** Menu recolhível para telas pequenas; o conteúdo vem pronto do servidor. */
export function MobileMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="lg:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="menu-mobile"
        onClick={() => setOpen((v) => !v)}
        className="h-10 rounded-lg border border-white/30 px-3 text-sm font-medium text-white"
      >
        {open ? 'Fechar' : 'Menu'}
      </button>
      {open ? (
        <div
          id="menu-mobile"
          className="absolute inset-x-0 top-16 z-20 bg-brand-deep p-4 shadow-lg"
          onClick={() => setOpen(false)}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
