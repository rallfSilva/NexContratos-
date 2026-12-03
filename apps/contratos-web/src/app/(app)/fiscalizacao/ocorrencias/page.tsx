import {
  OCCURRENCE_SEVERITIES,
  OCCURRENCE_STATUS,
  type OccurrenceSummary,
} from '@nexmind/contracts';
import { buttonClass, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { OccurrenceList } from '../record-lists';

export const metadata = { title: 'Ocorrências · Fiscalização · NexContratos' };

export default async function OccurrencesPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string; gravidade?: string; abertas?: string }>;
}) {
  const p = await searchParams;
  const situacao = p.situacao && p.situacao in OCCURRENCE_STATUS ? p.situacao : '';
  const gravidade = p.gravidade && p.gravidade in OCCURRENCE_SEVERITIES ? p.gravidade : '';
  const abertas = p.abertas === '1';
  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  if (gravidade) qs.set('severity', gravidade);
  if (abertas) qs.set('open', 'true');
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: OccurrenceSummary[] }>(`/v1/occurrences?${qs}`)),
  ]);
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fiscalização', href: '/fiscalizacao' }, { label: 'Ocorrências' }]}
      />
      <PageHeader
        title="Ocorrências"
        description="Não conformidades, ocorrências e registros da execução dos contratos, com tratamento e prazos."
        action={
          can(me, 'contracts:occurrence:create') ? (
            <Link href="/fiscalizacao/ocorrencias/nova" className={buttonClass('primary')}>
              Registrar ocorrência
            </Link>
          ) : null
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(OCCURRENCE_STATUS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Gravidade" htmlFor="gravidade">
          <select id="gravidade" name="gravidade" defaultValue={gravidade} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(OCCURRENCE_SEVERITIES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="abertas" value="1" defaultChecked={abertas} />
          Só as que pedem tratamento
        </label>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          <OccurrenceList items={result.data.items} empty="Nenhuma ocorrência encontrada" />
        </Card>
      )}
    </>
  );
}
