import { REPORT_KINDS, type ReportSummary } from '@nexmind/contracts';
import { buttonClass, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ReportList } from './report-list';

export const metadata = { title: 'Relatórios · Fiscalização · NexContratos' };

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ tipo?: string }>;
}) {
  const p = await searchParams;
  const tipo = p.tipo && p.tipo in REPORT_KINDS ? p.tipo : '';
  const qs = new URLSearchParams({ limit: '200' });
  if (tipo) qs.set('kind', tipo);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: ReportSummary[] }>(`/v1/inspection-reports?${qs}`)),
  ]);
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fiscalização', href: '/fiscalizacao' }, { label: 'Relatórios' }]}
      />
      <PageHeader
        title="Relatórios"
        description="PDFs emitidos com código de verificação e hash do arquivo. Toda emissão fica guardada."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/fiscalizacao/relatorios/verificar" className={buttonClass('ghost')}>
              Verificar código
            </Link>
            {can(me, 'contracts:inspection_report:issue') ? (
              <Link href="/fiscalizacao/relatorios/novo" className={buttonClass('primary')}>
                Emitir relatório
              </Link>
            ) : null}
          </div>
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Tipo" htmlFor="tipo">
          <select id="tipo" name="tipo" defaultValue={tipo} className={inputClass}>
            <option value="">Todos</option>
            {Object.entries(REPORT_KINDS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          <ReportList items={result.data.items} empty="Nenhum relatório emitido" />
        </Card>
      )}
    </>
  );
}
