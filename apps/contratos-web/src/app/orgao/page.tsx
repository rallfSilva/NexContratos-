import { Button, Card, NexMindLogo } from '@nexmind/ui';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { readSession } from '@/lib/session';
import { chooseTenant } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Escolha o órgão · NexContratos' };

export default async function ChooseTenantPage() {
  if (!(await readSession())) redirect('/entrar');
  const { items } = await api<{ items: { slug: string; name: string }[] }>(
    '/v1/me/tenants',
    {},
    { noTenant: true },
  );

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-6 px-4 py-12">
      <NexMindLogo variant="light" className="h-12 w-auto" />
      <div>
        <h1 className="text-2xl font-semibold text-brand-deep">
          Em qual órgão você vai trabalhar?
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Você tem vínculo com mais de um órgão. Pode trocar a qualquer momento.
        </p>
      </div>
      {items.length === 0 ? (
        <Card className="p-6" role="alert">
          <p className="font-medium">Sua conta ainda não tem vínculo ativo com nenhum órgão.</p>
          <p className="mt-1 text-sm text-slate-600">Peça a um administrador para incluir você.</p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((t) => (
            <li key={t.slug}>
              <form action={chooseTenant}>
                <input type="hidden" name="slug" value={t.slug} />
                <Button
                  type="submit"
                  variant="secondary"
                  className="h-14 w-full justify-start px-5 text-base"
                >
                  {t.name}
                </Button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
