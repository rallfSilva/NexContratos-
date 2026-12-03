import type { ReportSummary } from '@nexmind/contracts';
import { buttonClass, Card, CardHeader } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { ReportList } from './report-list';

/** Relatórios já emitidos de uma inspeção, ocorrência ou contrato, com o atalho para emitir. */
export async function ReportsCard({
  filter,
  newHref,
  canIssue,
}: {
  filter: Record<string, string>;
  newHref: string;
  canIssue: boolean;
}) {
  const qs = new URLSearchParams({ ...filter, limit: '20' });
  const result = await load(() => api<{ items: ReportSummary[] }>(`/v1/inspection-reports?${qs}`));
  return (
    <Card id="relatorios">
      <CardHeader
        title="Relatórios"
        action={
          canIssue ? (
            <Link href={newHref} className={buttonClass('secondary')}>
              Emitir relatório
            </Link>
          ) : null
        }
      />
      {result.error ? (
        <p className="p-5 text-sm text-fg-muted">Não foi possível carregar os relatórios.</p>
      ) : (
        <ReportList items={result.data.items} empty="Nenhum relatório emitido" />
      )}
    </Card>
  );
}
