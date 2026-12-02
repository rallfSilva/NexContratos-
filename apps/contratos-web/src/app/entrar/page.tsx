import { NexMindLogo, NexMindSymbol, buttonClass } from '@nexmind/ui';

const MESSAGES: Record<string, string> = {
  sessao: 'Sua sessão expirou. Entre novamente.',
  acesso: 'O acesso foi cancelado ou negado.',
  estado: 'Não foi possível validar o início do login. Tente novamente.',
  login: 'Não foi possível concluir o login. Tente novamente.',
};

export const metadata = { title: 'Entrar · NexContratos' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ erro?: string }>;
}) {
  const { erro } = await searchParams;
  const message = erro ? (MESSAGES[erro] ?? MESSAGES.login) : null;

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      {/* Painel escuro: o símbolo turquesa só aparece sobre #0B1F2A com texto branco (BRAND.md) */}
      <section className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-12 text-white lg:flex">
        <NexMindLogo variant="dark" className="h-14 w-auto self-start" title="NexMind" />
        <div className="space-y-4">
          <h2 className="max-w-md text-4xl font-semibold leading-tight tracking-tight">
            Gestão inteligente de contratos públicos.
          </h2>
          <p className="max-w-md text-lg text-slate-200">
            Contratos, fiscalização, aditivos e prazos em um só lugar, com trilha de auditoria
            verificável e conformidade com a Lei 14.133/2021.
          </p>
        </div>
        <p className="text-sm text-slate-300">NexMind · Soluções em Tecnologia</p>
        <NexMindSymbol
          variant="dark"
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -bottom-16 h-96 w-auto opacity-10"
        />
      </section>

      <section className="flex flex-col justify-center bg-surface px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm space-y-8">
          <div className="lg:hidden">
            <NexMindLogo variant="light" className="h-12 w-auto" />
          </div>
          <div className="space-y-2">
            <h1 className="text-3xl font-semibold tracking-tight text-heading">NexContratos</h1>
            <p className="text-fg-muted">Acesse com a sua conta institucional.</p>
          </div>

          {message ? (
            <p
              role="alert"
              className="rounded-lg border border-critical-line bg-critical-soft px-4 py-3 text-sm text-critical-fg"
            >
              {message}
            </p>
          ) : null}

          <a href="/login" className={buttonClass('primary', 'h-12 w-full text-base')}>
            Entrar
          </a>
          <p className="text-xs text-fg-subtle">
            O acesso é pessoal e fica registrado. Administradores usam verificação em duas etapas.
          </p>
        </div>
      </section>
    </main>
  );
}
