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
  const result = await load(() => api<PortalSettings>('/v1/portal-settings'));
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
      <Card className="p-5">
        <PortalSettingsForm settings={result.data} readOnly={!can(me, 'contracts:portal:manage')} />
      </Card>
    </>
  );
}
