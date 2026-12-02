import { DESIGNATION_ROLES, type DesignationList } from '@nexmind/contracts';
import {
  buttonClass,
  Card,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { load } from '@/lib/load';

export const metadata = { title: 'Gestores e fiscais · NexContratos' };

export default async function DesignationsPage({
  searchParams,
}: {
  searchParams: Promise<{ funcao?: string; todas?: string }>;
}) {
  const { funcao = '', todas = '' } = await searchParams;
  const qs = new URLSearchParams({ ativas: todas ? 'false' : 'true' });
  if (funcao in DESIGNATION_ROLES) qs.set('funcao', funcao);
  const result = await load(() => api<DesignationList>(`/v1/designations?${qs}`));

  return (
    <>
      <PageHeader
        title="Gestores e fiscais"
        description="Servidores designados para acompanhar a execução dos contratos (art. 117 da Lei 14.133/2021)."
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Função" htmlFor="funcao">
          <select id="funcao" name="funcao" defaultValue={funcao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(DESIGNATION_ROLES).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm text-fg">
          <input
            type="checkbox"
            name="todas"
            value="1"
            defaultChecked={!!todas}
            className="size-4"
          />
          Incluir revogadas e encerradas
        </label>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>

      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhuma designação encontrada"
              description="As designações são feitas na página de cada contrato."
            />
          ) : (
            <Table>
              <caption className="sr-only">Designações de gestores e fiscais</caption>
              <thead>
                <tr>
                  <Th>Servidor</Th>
                  <Th>Função</Th>
                  <Th>Contrato</Th>
                  <Th>Período</Th>
                  <Th>Ato</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((d) => (
                  <tr key={d.id}>
                    <Td className="font-medium">{d.person}</Td>
                    <Td>
                      {DESIGNATION_ROLES[d.role]}
                      {d.isSubstitute ? ' (substituto)' : ''}
                      {d.revokedAt ? <p className="text-xs text-fg-subtle">revogada</p> : null}
                    </Td>
                    <Td>
                      <Link
                        href={`/contratos/${d.contractId}`}
                        className="text-primary hover:underline"
                      >
                        {d.contractNumber}
                      </Link>
                    </Td>
                    <Td className="whitespace-nowrap tabular-nums">
                      {formatDay(d.startsOn)}
                      {d.endsOn ? ` a ${formatDay(d.endsOn)}` : ' em diante'}
                    </Td>
                    <Td>{d.actNumber ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
