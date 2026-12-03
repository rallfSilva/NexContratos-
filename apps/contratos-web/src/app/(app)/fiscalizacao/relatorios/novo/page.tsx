import type { InspectionDetail, OccurrenceDetail, ReportKind } from '@nexmind/contracts';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ContractPicker, isUuid } from '../../contract-picker';
import { contractTeam } from '../../team';
import { requestReport } from '../actions';
import { ReportForm } from '../report-form';

export const metadata = { title: 'Emitir relatório · NexContratos' };

/** O relatório parte de uma inspeção, de uma ocorrência ou do contrato inteiro. */
export default async function NewReportPage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string; inspecao?: string; ocorrencia?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:inspection_report:issue')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Fiscalização', href: '/fiscalizacao' },
        { label: 'Relatórios', href: '/fiscalizacao/relatorios' },
        { label: 'Emitir' },
      ]}
    />
  );

  let description: string;
  let kinds: ReportKind[];
  let hidden: Record<string, string>;
  if (isUuid(p.inspecao)) {
    const r = await load(() => api<InspectionDetail>(`/v1/inspections/${p.inspecao}`));
    if (r.error) return <Problem error={r.error} />;
    description = `Inspeção ${r.data.number}/${r.data.year} · contrato ${r.data.contract.number}`;
    kinds = ['inspecao', 'fotografico'];
    hidden = { inspectionId: r.data.id };
  } else if (isUuid(p.ocorrencia)) {
    const r = await load(() => api<OccurrenceDetail>(`/v1/occurrences/${p.ocorrencia}`));
    if (r.error) return <Problem error={r.error} />;
    description = `Ocorrência ${r.data.number}/${r.data.year} · contrato ${r.data.contract.number}`;
    kinds = ['ocorrencia'];
    hidden = { occurrenceId: r.data.id };
  } else if (isUuid(p.contrato)) {
    const r = await load(() => contractTeam(p.contrato!));
    if (r.error) return <Problem error={r.error} />;
    description = `Contrato ${r.data.contract.number} · ${r.data.contract.supplier.name}`;
    kinds = ['consolidado', 'providencias', 'fotografico'];
    hidden = { contractId: r.data.contract.id };
  } else {
    return (
      <>
        {crumbs}
        <PageHeader
          title="Emitir relatório"
          description="Escolha o contrato. Relatórios de uma inspeção ou ocorrência são emitidos na tela dela."
        />
        <ContractPicker />
      </>
    );
  }
  return (
    <>
      {crumbs}
      <PageHeader title="Emitir relatório" description={description} />
      <Card>
        <CardHeader title="Relatório" />
        <ReportForm action={requestReport} kinds={kinds} hidden={hidden} />
      </Card>
    </>
  );
}
