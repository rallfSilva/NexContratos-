import { Icon, NexMindLogo, NexMindSymbol, ThemeToggle, Tooltip } from '@nexmind/ui';
import { AppShell, SIDEBAR_COOKIE } from '@nexmind/ui/next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { auth } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { getMe } from '@/lib/me';
import { navFor } from '@/lib/nav-items';
import { GlobalSearch } from '@/components/global-search';

export const dynamic = 'force-dynamic';

const headerButton =
  'inline-flex h-10 w-10 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-muted hover:text-heading';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await auth.readSession())) redirect('/entrar');
  const me = await getMe().catch((error: unknown) => {
    if (error instanceof ApiError && error.slug === 'identity-unknown')
      redirect('/entrar?erro=acesso');
    throw error;
  });
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'collapsed';
  const displayName = me.user.name ?? me.user.email ?? 'Usuário';
  const canNotify = me.permissions.includes('core:notification:read');
  // O contador nunca derruba a página: sem resposta, o sino aparece sem número.
  const unread = canNotify
    ? await api<{ unread: number }>('/v1/notifications/unread-count')
        .then((r) => r.unread)
        .catch(() => 0)
    : 0;
  const bellLabel =
    unread > 0 ? `Notificações, ${unread} não ${unread === 1 ? 'lida' : 'lidas'}` : 'Notificações';

  return (
    <AppShell
      initialCollapsed={collapsed}
      brand={<NexMindLogo variant="dark" className="h-9 w-auto" />}
      brandCompact={<NexMindSymbol variant="dark" className="h-9 w-9" />}
      institution={
        <div className="rounded-lg bg-white/10 px-3 py-2.5">
          <p className="text-[11px] tracking-wider text-slate-300 uppercase">Instituição</p>
          <p className="mt-0.5 text-sm leading-snug font-medium" data-testid="tenant-name">
            {me.tenant.name}
          </p>
          <Link
            href="/orgao"
            className="mt-1 inline-block text-xs text-slate-200 underline-offset-2 hover:underline"
          >
            Trocar órgão
          </Link>
        </div>
      }
      groups={navFor(me)}
      breadcrumbLabels={{
        '/ajuda': 'Ajuda',
        '/busca': 'Busca',
        '/design-system': 'Design system',
        '/minha-area': 'Minha área',
        '/contratos/novo': 'Novo contrato',
        '/fornecedores/novo': 'Novo fornecedor',
        '/instituicoes/nova': 'Nova entidade',
        '/unidades/nova': 'Nova unidade',
        '/usuarios/convidar': 'Convidar usuário',
        '/perfis/novo': 'Novo perfil',
      }}
      actions={
        <>
          <div className="hidden md:block md:w-64 lg:w-72">
            <GlobalSearch />
          </div>
          <Link href="/busca" aria-label="Buscar" className={`${headerButton} md:hidden`}>
            <Icon name="search" />
          </Link>
          {canNotify ? (
            <Tooltip content={bellLabel} side="bottom">
              <Link
                href="/notificacoes"
                aria-label={bellLabel}
                className={`${headerButton} relative`}
                data-testid="notifications-bell"
              >
                <Icon name="bell" />
                {unread > 0 ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-white"
                  >
                    {unread > 99 ? '99+' : unread}
                  </span>
                ) : null}
              </Link>
            </Tooltip>
          ) : null}
          <Tooltip content="Ajuda" side="bottom">
            <Link href="/ajuda" aria-label="Ajuda" className={headerButton}>
              <Icon name="help" />
            </Link>
          </Tooltip>
          <div className="hidden md:block">
            <ThemeToggle />
          </div>
          <div className="ml-1 hidden items-center gap-2 border-l border-line pl-3 sm:flex">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-hover text-heading">
              <Icon name="user" size={16} />
            </span>
            <span className="max-w-40 truncate text-sm font-medium text-fg" data-testid="user-name">
              {displayName}
            </span>
          </div>
          <form action="/logout" method="post">
            <button type="submit" aria-label="Sair" title="Sair" className={headerButton}>
              <Icon name="logout" />
            </button>
          </form>
        </>
      }
    >
      {me.maintenanceNotice ? (
        <p
          role="status"
          data-testid="maintenance-notice"
          className={`mb-4 rounded-lg p-3 text-sm ${me.maintenanceNotice.level === 'warn' ? 'bg-warn-soft text-warn-fg' : 'bg-info-soft text-info-fg'}`}
        >
          {me.maintenanceNotice.message}
        </p>
      ) : null}
      {me.support ? (
        <p
          role="status"
          data-testid="support-access-banner"
          className="mb-4 rounded-lg bg-warn-soft p-3 text-sm text-warn-fg"
        >
          Acesso de suporte NexMind: você está vendo os dados de {me.tenant.name} só para leitura,
          com aprovação do órgão, até {formatDateTime(me.support.expiresAt)}. Cada acesso fica
          registrado.
        </p>
      ) : me.tenant.readOnly ? (
        <p
          role="status"
          data-testid="tenant-read-only"
          className="mb-4 rounded-lg bg-warn-soft p-3 text-sm text-warn-fg"
        >
          O acesso de {me.tenant.name} está suspenso: é possível consultar e exportar, mas não
          alterar dados. Nada foi apagado. Fale com a NexMind para regularizar.
        </p>
      ) : null}
      {children}
    </AppShell>
  );
}
