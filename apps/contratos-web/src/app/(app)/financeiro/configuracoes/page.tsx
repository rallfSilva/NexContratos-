import type { FinanceSettings } from '@nexmind/contracts';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { saveFinanceSettings } from './actions';
import { FinanceSettingsForm } from './settings-form';

export const metadata = { title: 'Configurações do financeiro · NexContratos' };

export default async function FinanceSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const { ok } = await searchParams;
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<FinanceSettings>('/v1/finance/settings')),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const manage = can(me, 'contracts:withholding_type:manage');
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Financeiro', href: '/financeiro' }, { label: 'Configurações' }]}
      />
      <PageHeader
        title="Configurações do financeiro"
        description="Prazos usados pelo painel e pelos alertas, e a data que ordena a fila de pagamento."
      />
      <Flash message={ok === 'salvo' ? 'Configurações salvas.' : null} />
      <Card>
        <CardHeader
          title="Prazos e fila"
          {...(manage ? {} : { description: 'Só o setor financeiro altera estas configurações.' })}
        />
        <FinanceSettingsForm
          action={saveFinanceSettings}
          initial={result.data}
          readOnly={!manage}
        />
      </Card>
    </>
  );
}
