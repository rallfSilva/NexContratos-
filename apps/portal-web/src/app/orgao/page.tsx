import { PORTAL_ACCOUNT_STATUS_LABELS, type PortalMe } from '@nexmind/contracts';
import { Button, Card, NexMindLogo } from '@nexmind/ui';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { auth } from '@/lib/auth';
import { deniedPath } from '@/lib/denied';
import { chooseTenant } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Escolha o órgão · Portal do Contratado' };

export default async function ChooseTenantPage({
  searchParams,
}: {
  searchParams: Promise<{ entrada?: string }>;
}) {
  if (!(await auth.readSession())) redirect('/entrar');
  const { entrada } = await searchParams;
  let me: PortalMe;
  try {
    me = await api<PortalMe>('/v1/portal/me', {}, { noTenant: true });
  } catch (error) {
    redirect(deniedPath(error));
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-6 px-4 py-12">
      <NexMindLogo variant="light" className="h-12 w-auto" />
      <div>
        <p className="mb-2 inline-block rounded-full bg-amber-300 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-slate-900">
          Área da contratada
        </p>
        <h1 className="text-2xl font-semibold text-heading">Com qual órgão você quer tratar?</h1>
        <p className="mt-1 text-sm text-fg-muted">
          Você representa a empresa junto a mais de um órgão. Cada órgão mostra só os contratos que
          liberou para você. Dá para trocar a qualquer momento.
        </p>
      </div>
      <ul className="space-y-3">
        {me.accounts.map((a) => (
          <li key={a.tenantSlug}>
            <form action={chooseTenant}>
              <input type="hidden" name="slug" value={a.tenantSlug} />
              <input type="hidden" name="entrada" value={entrada === '1' ? '1' : '0'} />
              <Button
                type="submit"
                variant="secondary"
                className="h-14 w-full justify-between px-5 text-base"
              >
                <span>{a.tenantName}</span>
                {a.status !== 'active' ? (
                  <span className="text-xs text-fg-muted">
                    {PORTAL_ACCOUNT_STATUS_LABELS[a.status]}
                  </span>
                ) : null}
              </Button>
            </form>
          </li>
        ))}
      </ul>
      <Card className="p-4 text-sm text-fg-muted">
        Não encontrou o órgão? O acesso é liberado pelo próprio órgão; procure o gestor do contrato.
      </Card>
      <form action="/logout" method="post">
        <Button type="submit" variant="ghost">
          Sair
        </Button>
      </form>
    </main>
  );
}
