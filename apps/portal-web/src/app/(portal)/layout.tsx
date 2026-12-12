import type { PortalMe } from '@nexmind/contracts';
import { Button, NexMindLogo, ThemeToggle } from '@nexmind/ui';
import { MobileMenu, Nav, type NavItem } from '@nexmind/ui/next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { api } from '@/lib/api';
import { auth } from '@/lib/auth';
import { deniedPath } from '@/lib/denied';

export const dynamic = 'force-dynamic';

const ITEMS: NavItem[] = [
  { href: '/', label: 'Início', icon: 'home' },
  { href: '/contratos', label: 'Contratos', icon: 'contract' },
  { href: '/pendencias', label: 'Pendências', icon: 'tasks' },
  { href: '/comunicacoes', label: 'Comunicações', icon: 'mail' },
  { href: '/avisos', label: 'Avisos', icon: 'bell' },
  { href: '/conta', label: 'Minha conta', icon: 'user' },
];

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  if (!(await auth.readSession())) redirect('/entrar');
  let me: PortalMe;
  try {
    me = await api<PortalMe>('/v1/portal/me', {}, { noTenant: true });
  } catch (error) {
    redirect(deniedPath(error));
  }
  const slug = (await cookies()).get('nx_portal_tenant')?.value;
  const current = me.accounts.find((a) => a.tenantSlug === slug);
  if (!current) redirect(me.accounts.length === 1 ? '/entrada' : '/orgao');
  if (current.status === 'suspended') redirect('/acesso-negado?motivo=suspensa');
  const unread = await api<{ unread: number }>('/v1/portal/notifications/unread-count')
    .then((r) => r.unread)
    .catch(() => 0);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className="hidden bg-sidebar p-5 text-white lg:flex lg:flex-col lg:gap-8">
        <Link href="/" aria-label="Portal do Contratado, início">
          <NexMindLogo variant="dark" className="h-10 w-auto" />
        </Link>
        <Nav items={ITEMS} />
        <p className="mt-auto text-xs text-slate-300">Portal do Contratado · NexContratos</p>
      </aside>

      <div className="flex min-w-0 flex-col">
        <div
          className="bg-amber-300 px-4 py-1.5 text-center text-xs font-semibold text-slate-900 lg:px-8"
          data-testid="portal-banner"
        >
          Área da contratada · você está vendo o que o órgão {current.tenantName} liberou para a sua
          empresa
        </div>
        <header className="relative flex h-16 items-center justify-between gap-2 bg-sidebar px-4 sm:gap-4 text-white lg:border-b lg:border-line lg:bg-surface lg:px-8 lg:text-heading">
          <MobileMenu>
            <Nav items={ITEMS} />
          </MobileMenu>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{current.tenantName}</p>
            {me.accounts.length > 1 ? (
              <Link href="/orgao" className="text-xs underline">
                Trocar de órgão
              </Link>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-3">
            <Link
              href="/avisos"
              className="relative rounded-lg px-2 py-1 text-sm font-medium hover:bg-white/10 lg:hover:bg-hover"
              aria-label={unread > 0 ? `Avisos, ${unread} não lidos` : 'Avisos'}
            >
              Avisos
              {unread > 0 ? (
                <span className="ml-1 rounded-full bg-amber-300 px-1.5 text-xs font-semibold text-slate-900">
                  {unread > 99 ? '99+' : unread}
                </span>
              ) : null}
            </Link>
            <span className="hidden text-sm sm:inline">{me.fullName}</span>
            <ThemeToggle className="hidden sm:inline-flex" />
            <form action="/logout" method="post">
              <Button
                type="submit"
                variant="ghost"
                className="h-9 px-3 text-white hover:bg-white/10 lg:text-heading lg:hover:bg-hover"
              >
                Sair
              </Button>
            </form>
          </div>
        </header>
        <main className="flex-1 bg-surface-muted px-4 py-8 lg:px-8">
          <div className="mx-auto max-w-5xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
