import { ACTION_STATUS, type CorrectiveActionSummary } from '@nexmind/contracts';
import { buttonClass, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { ActionList } from '../record-lists';

export const metadata = { title: 'Providências · Fiscalização · NexContratos' };

export default async function ActionsPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string; vencidas?: string; minhas?: string }>;
}) {
  const p = await searchParams;
  const situacao = p.situacao && p.situacao in ACTION_STATUS ? p.situacao : '';
  const vencidas = p.vencidas === '1';
  const minhas = p.minhas === '1';
  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  if (vencidas) qs.set('overdue', 'true');
  if (minhas) qs.set('mine', 'true');
  const result = await load(() =>
    api<{ items: CorrectiveActionSummary[] }>(`/v1/corrective-actions?${qs}`),
  );
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fiscalização', href: '/fiscalizacao' }, { label: 'Providências' }]}
      />
      <PageHeader
        title="Providências"
        description="Ações corretivas com responsável e prazo, abertas a partir de ocorrências e inspeções."
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(ACTION_STATUS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="minhas" value="1" defaultChecked={minhas} />
          Só as minhas
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="vencidas" value="1" defaultChecked={vencidas} />
          Só vencidas
        </label>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          <ActionList items={result.data.items} empty="Nenhuma providência encontrada" />
        </Card>
      )}
    </>
  );
}
