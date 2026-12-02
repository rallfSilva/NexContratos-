'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { cn } from './cn';
import { Icon, type IconName } from './icons';
import { Tooltip } from './overlay';
import { SIDEBAR_COOKIE } from './shell-constants';

export interface ShellNavItem {
  href: string;
  label: string;
  icon: IconName;
  /** Módulo ainda não construído: leva à página "em desenvolvimento". */
  soon?: boolean;
}

export interface ShellNavGroup {
  label: string;
  items: ShellNavItem[];
}

function isActive(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

function SidebarNav({
  groups,
  collapsed,
  onNavigate,
}: {
  groups: ShellNavGroup[];
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <nav aria-label="Navegação principal" className="space-y-5">
      {groups.map((g) => (
        <div key={g.label}>
          {collapsed ? (
            <div className="mx-3 mb-2 border-t border-white/15" aria-hidden="true" />
          ) : (
            <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
              {g.label}
            </p>
          )}
          <ul className="space-y-0.5">
            {g.items.map((item) => {
              const active = isActive(pathname, item.href);
              const link = (
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-3 rounded-lg py-2 text-sm font-medium transition-colors',
                    collapsed ? 'justify-center px-2' : 'px-3',
                    active
                      ? 'bg-white text-[#1e5470]'
                      : item.soon
                        ? 'text-slate-300 hover:bg-white/10'
                        : 'text-slate-100 hover:bg-white/10',
                  )}
                >
                  <Icon name={item.icon} />
                  <span className={collapsed ? 'sr-only' : 'flex-1 leading-tight'}>
                    {item.label}
                  </span>
                  {item.soon && !collapsed ? (
                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-1.5 text-[10px] font-medium tracking-wide uppercase',
                        active
                          ? 'border-[#1e5470]/40 text-[#1e5470]'
                          : 'border-white/25 text-slate-300',
                      )}
                    >
                      Em breve
                    </span>
                  ) : null}
                </Link>
              );
              return (
                <li key={item.href}>
                  {collapsed ? (
                    <Tooltip content={item.soon ? `${item.label} (em breve)` : item.label}>
                      {link}
                    </Tooltip>
                  ) : (
                    link
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Breadcrumb derivado da rota atual e dos rótulos do menu. */
function AutoBreadcrumb({
  groups,
  extraLabels,
}: {
  groups: ShellNavGroup[];
  extraLabels?: Record<string, string>;
}) {
  const pathname = usePathname();
  const labels = new Map<string, string>(Object.entries(extraLabels ?? {}));
  for (const g of groups) for (const i of g.items) labels.set(i.href, i.label);
  const parts = pathname.split('/').filter(Boolean);
  const crumbs = [{ href: '/', label: 'Início' }];
  let acc = '';
  for (const p of parts) {
    acc += `/${p}`;
    const label = labels.get(acc);
    if (label) crumbs.push({ href: acc, label });
  }
  return (
    <nav aria-label="Você está em" className="min-w-0">
      <ol className="flex items-center gap-1 truncate text-sm text-fg-muted">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={c.href} className="flex min-w-0 items-center gap-1">
              {last ? (
                <span aria-current="page" className="truncate font-medium text-fg">
                  {c.label}
                </span>
              ) : (
                <Link href={c.href} className="truncate hover:text-heading hover:underline">
                  {c.label}
                </Link>
              )}
              {last ? null : <Icon name="chevron-right" size={14} className="shrink-0" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Estrutura da aplicação: sidebar recolhível (preferência em cookie, lida no servidor para
 * não piscar), cabeçalho com breadcrumb e ações, e menu em painel lateral no celular.
 */
export function AppShell({
  brand,
  brandCompact,
  institution,
  groups,
  breadcrumbLabels,
  actions,
  initialCollapsed = false,
  children,
}: {
  brand: ReactNode;
  brandCompact: ReactNode;
  institution: ReactNode;
  groups: ShellNavGroup[];
  breadcrumbLabels?: Record<string, string>;
  actions: ReactNode;
  initialCollapsed?: boolean;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? 'collapsed' : 'expanded'}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <div
      className={cn(
        'min-h-screen lg:grid',
        collapsed ? 'lg:grid-cols-[4.5rem_1fr]' : 'lg:grid-cols-[17rem_1fr]',
      )}
    >
      <a
        href="#conteudo"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 text-heading focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Pular para o conteúdo
      </a>

      <aside
        className={cn(
          'sticky top-0 hidden h-screen flex-col gap-5 bg-sidebar py-5 text-white lg:flex',
          collapsed ? 'px-2' : 'px-4',
        )}
      >
        <div className={cn('flex items-center', collapsed ? 'justify-center' : 'px-1')}>
          <Link href="/" aria-label="NexContratos, página inicial">
            {collapsed ? brandCompact : brand}
          </Link>
        </div>
        {collapsed ? null : <div className="px-1">{institution}</div>}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <SidebarNav groups={groups} collapsed={collapsed} />
        </div>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}
          className={cn(
            'flex items-center gap-2 rounded-lg py-2 text-sm text-slate-200 hover:bg-white/10',
            collapsed ? 'justify-center px-2' : 'px-3',
          )}
        >
          <Icon name={collapsed ? 'panel-open' : 'panel-close'} />
          {collapsed ? null : 'Recolher menu'}
        </button>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface px-4 lg:px-8">
          <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
            <DialogPrimitive.Trigger
              aria-label="Abrir menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line text-heading lg:hidden"
            >
              <Icon name="menu" />
            </DialogPrimitive.Trigger>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-overlay lg:hidden" />
              <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col gap-5 overflow-y-auto bg-sidebar p-5 text-white lg:hidden">
                <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
                <DialogPrimitive.Description className="sr-only">
                  Navegação principal do NexContratos
                </DialogPrimitive.Description>
                <div className="flex items-center justify-between">
                  {brand}
                  <DialogPrimitive.Close
                    aria-label="Fechar menu"
                    className="rounded-md p-1.5 hover:bg-white/10"
                  >
                    <Icon name="close" />
                  </DialogPrimitive.Close>
                </div>
                {institution}
                <SidebarNav
                  groups={groups}
                  collapsed={false}
                  onNavigate={() => setMobileOpen(false)}
                />
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>

          <div className="hidden min-w-0 flex-1 sm:block">
            <AutoBreadcrumb groups={groups} extraLabels={breadcrumbLabels} />
          </div>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">{actions}</div>
        </header>
        <main id="conteudo" tabIndex={-1} className="flex-1 bg-surface-muted px-4 py-8 lg:px-8">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
