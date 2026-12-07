import { Button, NexMindLogo, ThemeToggle } from '@nexmind/ui';
import { MobileMenu, Nav, type NavItem } from '@nexmind/ui/next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { auth } from '@/lib/auth';
import { can, getPlatformUser, ROLE_LABEL } from '@/lib/platform';

export const dynamic = 'force-dynamic';

/** Itens do menu e a permissão que cada um exige (a API confere de novo em cada rota). */
const ITEMS: (NavItem & { permission: string })[] = [
  { href: '/', label: 'Resumo', icon: 'dashboard', permission: 'platform:tenants:read' },
  { href: '/clientes', label: 'Clientes', icon: 'building', permission: 'platform:tenants:read' },
  {
    href: '/planos',
    label: 'Planos e módulos',
    icon: 'document',
    permission: 'platform:tenants:read',
  },
  {
    href: '/integracoes',
    label: 'Integração PNCP',
    icon: 'activity',
    permission: 'platform:tenants:read',
  },
  { href: '/nexmind-ai', label: 'NexMind AI', icon: 'sparkles', permission: 'platform:usage:read' },
  { href: '/equipe', label: 'Equipe NexMind', icon: 'users', permission: 'platform:team:manage' },
  {
    href: '/suporte',
    label: 'Acesso de suporte',
    icon: 'shield',
    permission: 'platform:support:request',
  },
  { href: '/saude', label: 'Saúde', icon: 'activity', permission: 'platform:health:read' },
  { href: '/auditoria', label: 'Auditoria', icon: 'shield', permission: 'platform:audit:read' },
  {
    href: '/configuracoes',
    label: 'Configurações',
    icon: 'settings',
    permission: 'platform:settings:manage',
  },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await auth.readSession())) redirect('/entrar');
  const user = await getPlatformUser().catch((error: unknown) => {
    if (error instanceof ApiError && error.problem.status === 403) {
      redirect(
        error.problem.type?.endsWith(':mfa-required')
          ? '/acesso-negado?motivo=mfa'
          : '/acesso-negado',
      );
    }
    throw error;
  });
  const items: NavItem[] = ITEMS.filter((i) => can(user, i.permission)).map((i) => ({
    href: i.href,
    label: i.label,
    icon: i.icon,
  }));

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className="hidden bg-sidebar p-5 text-white lg:flex lg:flex-col lg:gap-8">
        <Link href="/" aria-label="Painel NexMind, página inicial">
          <NexMindLogo variant="dark" className="h-10 w-auto" />
        </Link>
        <Nav items={items} />
        <p className="mt-auto text-xs text-slate-300">Painel NexMind</p>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="relative flex h-16 items-center justify-between gap-4 bg-sidebar px-4 text-white lg:border-b lg:border-line lg:bg-surface lg:px-8 lg:text-heading">
          <MobileMenu>
            <Nav items={items} />
          </MobileMenu>
          <p className="truncate text-sm font-medium">Administração da plataforma</p>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm sm:inline" data-testid="platform-user">
              {user.fullName} · {ROLE_LABEL[user.role]}
            </span>
            <ThemeToggle className="hidden sm:inline-flex" />
            <form action="/logout" method="post">
              <Button
                type="submit"
                variant="ghost"
                className="h-9 text-white hover:bg-white/10 lg:text-heading lg:hover:bg-hover"
              >
                Sair
              </Button>
            </form>
          </div>
        </header>
        <main className="flex-1 bg-surface-muted px-4 py-8 lg:px-8">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
