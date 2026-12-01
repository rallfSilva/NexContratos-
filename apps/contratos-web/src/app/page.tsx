import Image from 'next/image';
import logo from '@nexmind/ui/brand/nexmind-logo.svg';
import { ApiStatus } from './api-status';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-10 px-4 py-16 sm:px-6">
      <header className="space-y-6">
        <Image src={logo} alt="NexMind – Soluções em Tecnologia" priority className="h-14 w-auto" />
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight text-brand-deep sm:text-4xl">
            NexContratos
          </h1>
          <p className="text-lg text-slate-700">Gestão inteligente de contratos públicos.</p>
        </div>
      </header>

      <section className="rounded-xl border border-brand-mist bg-brand-mist/60 p-6">
        <h2 className="font-semibold text-brand-deep">Ambiente em construção</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-700">
          A fundação da plataforma está sendo montada. O acesso com login, a navegação completa e as
          telas de usuários, unidades e perfis chegam nas próximas etapas.
        </p>
      </section>

      <ApiStatus />
    </main>
  );
}
