import type { CommitmentDetail } from '@nexmind/contracts';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { updateCommitment } from '../../actions';
import { CommitmentForm } from '../../commitment-form';

export const metadata = { title: 'Editar empenho · NexContratos' };

export default async function EditCommitmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<CommitmentDetail>(`/v1/commitments/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  if (!can(me, 'contracts:commitment:create')) return <Denied />;
  const c = result.data;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Empenhos', href: '/financeiro/empenhos' },
          { label: c.number, href: `/financeiro/empenhos/${c.id}` },
          { label: 'Editar' },
        ]}
      />
      <PageHeader
        title={`Editar empenho ${c.number}`}
        description="O valor do empenho muda só por movimento (reforço, anulação ou estorno)."
      />
      <Card>
        <CardHeader title="Dados do empenho" />
        <CommitmentForm
          action={updateCommitment}
          hidden={{ id: c.id }}
          initial={{
            number: c.number,
            issuedOn: c.issuedOn,
            kind: c.kind,
            processNumber: c.processNumber ?? '',
            budgetUnit: c.budgetUnit ?? '',
            programWork: c.programWork ?? '',
            expenseNature: c.expenseNature ?? '',
            fundingSource: c.fundingSource ?? '',
            allocationCode: c.allocationCode ?? '',
            description: c.description ?? '',
            rpStatus: c.rpStatus,
            rpInscribedOn: c.rpInscribedOn ?? '',
            rpDocument: c.rpDocument ?? '',
          }}
          mode="edit"
          submitLabel="Salvar alterações"
        />
      </Card>
    </>
  );
}
