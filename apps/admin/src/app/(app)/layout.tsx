import { Button, NexMindLogo } from '@nexmind/ui';
import { MobileMenu, Nav, type NavItem } from '@nexmind/ui/next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { auth } from '@/lib/auth';
import { getPlatformUser, ROLE_LABEL } from '@/lib/platform';

export const dynamic = 'force-dynamic';

const ITEMS: NavItem[] = [
  { href: '/', label: 'Resumo', icon: '▦' },
  { href: '/clientes', label: 'Clientes', icon: '⌂' },
  { href: '/planos', label: 'Planos e módulos', icon: '☰' },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await auth.readSession())) redirect('/entrar');
  const user = await getPlatformUser().catch((error: unknown) => {
    if (error instanceof ApiError && error.problem.status === 403) redirect('/acesso-negado');
    throw error;
  });

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className="hidden bg-brand-night p-5 text-white lg:flex lg:flex-col lg:gap-8">
        <Link href="/" aria-label="Painel NexMind, página inicial">
          <NexMindLogo variant="dark" className="h-10 w-auto" />
        </Link>
        <Nav items={ITEMS} />
        <p className="mt-auto text-xs text-slate-300">Painel NexMind · somente leitura</p>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="relative flex h-16 items-center justify-between gap-4 bg-brand-night px-4 text-white lg:border-b lg:border-slate-200 lg:bg-white lg:px-8 lg:text-brand-deep">
          <MobileMenu>
            <Nav items={ITEMS} />
          </MobileMenu>
          <p className="truncate text-sm font-medium">Administração da plataforma</p>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm sm:inline" data-testid="platform-user">
              {user.fullName} · {ROLE_LABEL[user.role]}
            </span>
            <form action="/logout" method="post">
              <Button
                type="submit"
                variant="ghost"
                className="h-9 text-white hover:bg-white/10 lg:text-brand-deep lg:hover:bg-brand-mist"
              >
                Sair
              </Button>
            </form>
          </div>
        </header>
        <main className="flex-1 bg-slate-50 px-4 py-8 lg:px-8">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
