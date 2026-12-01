import Image from 'next/image';
import logo from '@nexmind/ui/brand/nexmind-logo-dark.svg';
import { ApiStatus } from './api-status';

export const dynamic = 'force-dynamic';

export default function AdminHomePage() {
  return (
    <main className="min-h-screen">
      <header className="bg-brand-night">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <Image
            src={logo}
            alt="NexMind – Soluções em Tecnologia"
            priority
            className="h-10 w-auto"
          />
          <span className="rounded-full border border-brand-teal/60 px-3 py-1 text-xs font-medium text-brand-teal">
            Painel da plataforma
          </span>
        </div>
      </header>

      <div className="mx-auto grid max-w-5xl gap-6 px-4 py-10 sm:px-6 md:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-2xl font-semibold text-brand-deep">Painel NexMind</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-700">
            Ambiente separado da equipe NexMind para cadastrar órgãos, planos, módulos e limites. As
            telas chegam na Etapa F, com login próprio.
          </p>
        </section>
        <ApiStatus />
      </div>
    </main>
  );
}
