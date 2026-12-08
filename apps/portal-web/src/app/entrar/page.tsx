import { buttonClass, NexMindLogo } from '@nexmind/ui';

const MESSAGES: Record<string, string> = {
  sessao: 'Sua sessão expirou. Entre novamente.',
  acesso: 'O acesso foi cancelado ou negado.',
  estado: 'Não foi possível validar o início do login. Tente novamente.',
  login: 'Não foi possível concluir o login. Tente novamente.',
};

export const metadata = { title: 'Entrar · Portal do Contratado' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ erro?: string }>;
}) {
  const { erro } = await searchParams;
  const message = erro ? (MESSAGES[erro] ?? MESSAGES.login) : null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-sidebar px-6 py-12 text-white">
      <div className="w-full max-w-sm space-y-8">
        <NexMindLogo variant="dark" className="h-14 w-auto" />
        <div className="space-y-2">
          <p className="inline-block rounded-full bg-amber-300 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-slate-900">
            Área da contratada
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">Portal do Contratado</h1>
          <p className="text-slate-200">
            Acompanhe os contratos que o órgão liberou para a sua empresa. O acesso é por convite do
            órgão, com verificação em duas etapas.
          </p>
        </div>
        {message ? (
          <p
            role="alert"
            className="rounded-lg border border-critical-line bg-critical-soft px-4 py-3 text-sm text-critical-fg"
          >
            {message}
          </p>
        ) : null}
        <a
          href="/login?returnTo=/entrada"
          className={buttonClass(
            'primary',
            'h-12 w-full bg-surface text-base text-heading hover:bg-hover',
          )}
        >
          Entrar
        </a>
        <p className="text-xs text-slate-300">
          O acesso é pessoal e fica registrado. Servidores do órgão usam o NexContratos, não este
          portal.
        </p>
      </div>
    </main>
  );
}
