import { Button, NexMindLogo, ThemeToggle } from '@nexmind/ui';
import { MobileMenu, Nav } from '@nexmind/ui/next';
import Link from 'next/link';
import { ApiError } from '@/lib/api';
import { getMe } from '@/lib/me';
import { navFor } from '@/lib/nav-items';
import { auth } from '@/lib/auth';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await auth.readSession())) redirect('/entrar');
  const me = await getMe().catch((error: unknown) => {
    if (error instanceof ApiError && error.slug === 'identity-unknown')
      redirect('/entrar?erro=acesso');
    throw error;
  });
  const items = navFor(me);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[17rem_1fr]">
      <aside className="hidden bg-sidebar p-5 text-white lg:flex lg:flex-col lg:gap-8">
        <Link href="/" aria-label="NexContratos, página inicial">
          <NexMindLogo variant="dark" className="h-10 w-auto" />
        </Link>
        <Nav items={items} />
        <p className="mt-auto text-xs text-slate-200">NexContratos · NexMind</p>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="relative flex h-16 items-center justify-between gap-4 bg-sidebar px-4 text-white lg:border-b lg:border-line lg:bg-surface lg:px-8 lg:text-heading">
          <MobileMenu>
            <Nav items={items} />
          </MobileMenu>
          <p className="truncate text-sm font-medium" data-testid="tenant-name">
            {me.tenant.name}
          </p>
          <div className="flex items-center gap-3">
            <Link
              href="/orgao"
              className="hidden text-sm underline-offset-2 hover:underline sm:inline"
            >
              Trocar órgão
            </Link>
            <span className="hidden text-sm sm:inline" data-testid="user-name">
              {me.user.name ?? me.user.email}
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
        <main id="conteudo" className="flex-1 bg-surface-muted px-4 py-8 lg:px-8">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
