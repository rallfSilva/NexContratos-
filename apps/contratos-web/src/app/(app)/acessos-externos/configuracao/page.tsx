import type { PortalSettings } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { PortalSettingsForm } from './settings-form';

export const metadata = { title: 'Configuração do portal · NexContratos' };

export default async function PortalSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const { ok } = await searchParams;
  const me = await getMe();
  const [result, email] = await Promise.all([
    load(() => api<PortalSettings>('/v1/portal-settings')),
    load(() =>
      api<{ configured: boolean; available: boolean }>('/v1/portal-settings/email-status'),
    ),
  ]);
  if (result.error) return <Problem error={result.error} />;
  return (
    <>
      <Link href="/acessos-externos" className="text-sm underline">
        Voltar ao portal da contratada
      </Link>
      <PageHeader
        title="Configuração do portal"
        description="O que a contratada vê além dos dados básicos e por quanto tempo depois do fim da vigência. Vale para todos os contratos do órgão."
      />
      <Flash message={ok ? 'Configuração salva e registrada na auditoria.' : null} />
      {email.data ? (
        <Card className="mb-4 p-5 text-sm">
          <h2 className="font-semibold text-heading">Avisos por e-mail</h2>
          <p className="mt-1 text-fg-muted">
            {!email.data.configured
              ? 'O servidor de e-mail do portal não está configurado neste ambiente. Os avisos à contratada e à equipe ficam só no sistema.'
              : email.data.available
                ? 'Ligado. A contratada e a equipe recebem só o aviso e o link, conforme as preferências de cada pessoa.'
                : 'O órgão desligou os e-mails de aviso nas configurações. Os avisos ficam só no sistema.'}
          </p>
        </Card>
      ) : null}
      <Card className="p-5">
        <PortalSettingsForm settings={result.data} readOnly={!can(me, 'contracts:portal:manage')} />
      </Card>
    </>
  );
}
