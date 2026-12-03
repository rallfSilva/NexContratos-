import { MEASUREMENT_STATUS, type MeasurementSummary } from '@nexmind/contracts';
import { Badge, buttonClass, Card, EmptyState, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { MEASUREMENT_STATUS_TONE } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Medições · Fiscalização · NexContratos' };

export default async function MeasurementsPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string }>;
}) {
  const p = await searchParams;
  const situacao = p.situacao && p.situacao in MEASUREMENT_STATUS ? p.situacao : '';
  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: MeasurementSummary[] }>(`/v1/measurements?${qs}`)),
  ]);
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fiscalização', href: '/fiscalizacao' }, { label: 'Medições' }]}
      />
      <PageHeader
        title="Medições"
        description="O fiscal mede o que foi executado no período e o gestor atesta. É a base para a liquidação, que é outro ato."
        action={
          can(me, 'contracts:measurement:create') ? (
            <Link href="/fiscalizacao/medicoes/nova" className={buttonClass('primary')}>
              Nova medição
            </Link>
          ) : null
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(MEASUREMENT_STATUS).map(([v, l]) => (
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
          {result.data.items.length === 0 ? (
            <EmptyState title="Nenhuma medição encontrada" />
          ) : (
            <ul className="divide-y divide-line">
              {result.data.items.map((m) => (
                <li key={m.id}>
                  <Link
                    href={`/fiscalizacao/medicoes/${m.id}`}
                    className="flex flex-wrap items-start justify-between gap-3 p-4 hover:bg-hover/40"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-primary">
                        Medição {m.number}/{m.year} · {formatDate(m.periodStart)} a{' '}
                        {formatDate(m.periodEnd)}
                      </p>
                      <p className="text-sm text-fg-muted">
                        Contrato {m.contract.number} · {m.contract.supplierName} · {m.itemCount}{' '}
                        item(ns)
                      </p>
                    </div>
                    <Badge tone={MEASUREMENT_STATUS_TONE[m.status] ?? 'neutral'}>
                      {MEASUREMENT_STATUS[m.status]}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
