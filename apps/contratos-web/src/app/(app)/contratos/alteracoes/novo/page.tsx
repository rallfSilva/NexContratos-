import type { ContractDetail } from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ContractPicker, isUuid } from '../../../fiscalizacao/contract-picker';
import { createChange } from '../actions';
import { ChangeForm } from '../change-form';
import { changeFormOptions } from '../form-options';
import { emptyLine } from '../line-draft';

export const metadata = { title: 'Novo pedido de alteração · NexContratos' };

export default async function NewChangePage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:change:request')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Gestão contratual' },
        { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
        { label: 'Novo pedido' },
      ]}
    />
  );
  if (!isUuid(p.contrato)) {
    return (
      <>
        {crumbs}
        <PageHeader
          title="Novo pedido de alteração"
          description="Escolha o contrato vigente ou suspenso que será alterado."
        />
        <ContractPicker />
      </>
    );
  }
  const contract = await load(() =>
    api<ContractDetail>(`/v1/contracts/${encodeURIComponent(p.contrato!)}`),
  );
  if (contract.error) return <Problem error={contract.error} />;
  const c = contract.data;
  const options = await changeFormOptions(c);
  if (options.error) return <Problem error={options.error} />;
  return (
    <>
      {crumbs}
      <PageHeader
        title="Novo pedido de alteração"
        description={`Contrato ${c.number} · ${c.supplier.name}`}
        action={
          <Link href="/contratos/alteracoes/novo" className={buttonClass('ghost')}>
            Trocar contrato
          </Link>
        }
      />
      <Card>
        <CardHeader
          title="Dados do pedido"
          description="O pedido segue o fluxo configurado para o tipo. Nada muda no contrato até a formalização do instrumento."
        />
        <ChangeForm
          action={createChange}
          hidden={{ contractId: c.id }}
          types={options.types}
          items={options.items}
          units={options.units}
          commitments={options.commitments}
          initial={{ requestedOn: todayIso() }}
          initialLines={[emptyLine()]}
          submitLabel="Registrar pedido"
        />
      </Card>
    </>
  );
}
