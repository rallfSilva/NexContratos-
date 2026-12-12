import { NexMindLogo } from '@nexmind/ui';

export const dynamic = 'force-static';
export const metadata = { title: 'Sem conexão · Portal Contratado' };

/** Página "sem conexão": a única que o app guarda no aparelho. */
export default function OfflinePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <NexMindLogo className="h-12 w-auto" />
      <h1 className="text-xl font-semibold text-heading">Sem conexão</h1>
      <p className="max-w-sm text-sm text-fg-muted">
        O aparelho está sem internet. O sistema não guarda dados no aparelho; quando a conexão
        voltar, tente de novo.
      </p>
      {/* Recarga completa de propósito: sem conexão, a navegação do cliente não serve. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg">
        Tentar de novo
      </a>
      <p className="text-xs text-fg-subtle">Versão {process.env.NEXT_PUBLIC_APP_VERSION}</p>
    </main>
  );
}
