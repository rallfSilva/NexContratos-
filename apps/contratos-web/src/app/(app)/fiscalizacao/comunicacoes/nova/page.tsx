import type { ContractDetail, OccurrenceDetail } from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ContractPicker, isUuid } from '../../contract-picker';
import { CommunicationForm } from '../../record-dialogs';
import { createCommunication } from '../actions';

export const metadata = { title: 'Nova comunicação · NexContratos' };

export default async function NewCommunicationPage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string; ocorrencia?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:communication:draft')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Fiscalização', href: '/fiscalizacao' },
        { label: 'Comunicações', href: '/fiscalizacao/comunicacoes' },
        { label: 'Nova' },
      ]}
    />
  );
  if (!isUuid(p.contrato)) {
    return (
      <>
        {crumbs}
        <PageHeader title="Nova comunicação" description="Escolha o contrato." />
        <ContractPicker />
      </>
    );
  }
  const [contract, occurrence] = await Promise.all([
    load(() => api<ContractDetail>(`/v1/contracts/${p.contrato}`)),
    isUuid(p.ocorrencia)
      ? load(() => api<OccurrenceDetail>(`/v1/occurrences/${p.ocorrencia}`))
      : null,
  ]);
  if (contract.error) return <Problem error={contract.error} />;
  const c = contract.data;
  const o = occurrence?.data;
  return (
    <>
      {crumbs}
      <PageHeader
        title="Nova comunicação"
        description={`Contrato ${c.number} · ${c.supplier.name}${o ? ` · ocorrência ${o.number}/${o.year}` : ''}`}
        action={
          o ? null : (
            <Link href="/fiscalizacao/comunicacoes/nova" className={buttonClass('ghost')}>
              Trocar contrato
            </Link>
          )
        }
      />
      <Card>
        <CardHeader
          title="Rascunho"
          description="Fica em rascunho até ser enviada para aprovação do gestor; só depois de aprovada pode ser enviada à contratada."
        />
        <CommunicationForm
          action={createCommunication}
          hidden={{ contractId: c.id, occurrenceId: o?.id ?? '' }}
          initial={{
            recipientName: c.supplierRepresentative?.name ?? c.supplier.name,
            recipientEmail: c.supplierRepresentative?.email ?? c.supplierContact.email ?? '',
            subject: o ? `Ocorrência ${o.number}/${o.year} — contrato ${c.number}` : '',
            kind: o ? 'notificacao_providencias' : 'solicitacao_esclarecimento',
          }}
        />
      </Card>
    </>
  );
}
