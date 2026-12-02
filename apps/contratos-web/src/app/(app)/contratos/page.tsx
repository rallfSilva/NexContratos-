import { CONTRACT_STATUS, type ContractList } from '@nexmind/contracts';
import { buttonClass, Card, EmptyState, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { ContractTable } from '@/components/contract-table';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Contratos · NexContratos' };

const PAGE = 25;
const WINDOWS = ['30', '60', '90', '180'];

const SCOPE_NOTE = {
  all: null,
  scoped: 'Você vê os contratos das entidades e unidades do seu perfil.',
  assigned: 'Você vê só os contratos em que está designado como gestor ou fiscal.',
} as const;

export default async function ContractsPage({
  searchParams,
}: {
  searchParams: Promise<{ busca?: string; situacao?: string; vencendo?: string; pagina?: string }>;
}) {
  const { busca = '', situacao = '', vencendo = '', pagina = '1' } = await searchParams;
  const page = Math.max(1, Number.parseInt(pagina, 10) || 1);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String((page - 1) * PAGE) });
  if (busca) qs.set('busca', busca);
  if (situacao in CONTRACT_STATUS) qs.set('situacao', situacao);
  const days = Number.parseInt(vencendo, 10);
  if (days >= 1 && days <= 365) qs.set('vencendo', String(days));
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<ContractList>(`/v1/contracts?${qs}`)),
  ]);
  const filters = { busca, situacao, vencendo };
  const hrefFor = (p: number) => {
    const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    q.set('pagina', String(p));
    return `/contratos?${q}`;
  };
  const note = result.data ? SCOPE_NOTE[result.data.scope] : null;

  return (
    <>
      <PageHeader
        title="Contratos"
        description={note ?? 'Contratos do órgão, de todas as entidades.'}
        action={
          can(me, 'contracts:contract:create') ? (
            <Link href="/contratos/novo" className={buttonClass('primary')}>
              Novo contrato
            </Link>
          ) : null
        }
      />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Número, objeto, processo ou fornecedor" htmlFor="busca">
          <input id="busca" name="busca" defaultValue={busca} className={inputClass} />
        </Field>
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(CONTRACT_STATUS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Vigentes que vencem em" htmlFor="vencendo">
          <select id="vencendo" name="vencendo" defaultValue={vencendo} className={inputClass}>
            <option value="">Qualquer prazo</option>
            {(WINDOWS.includes(vencendo) || !vencendo ? WINDOWS : [...WINDOWS, vencendo]).map(
              (d) => (
                <option key={d} value={d}>
                  até {d} dias
                </option>
              ),
            )}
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
            <EmptyState
              title="Nenhum contrato encontrado"
              description={
                busca || situacao || vencendo
                  ? 'Ajuste a busca ou os filtros.'
                  : 'Os contratos registrados aparecem aqui.'
              }
            />
          ) : (
            <>
              <ContractTable items={result.data.items} caption="Contratos do órgão" />
              <div className="flex items-center justify-between gap-3 border-t border-line p-4">
                <p className="text-sm text-fg-muted">
                  {result.data.total} contrato{result.data.total === 1 ? '' : 's'}
                </p>
                <Pagination
                  page={page}
                  pageCount={Math.ceil(result.data.total / PAGE)}
                  hrefFor={hrefFor}
                />
              </div>
            </>
          )}
        </Card>
      )}
    </>
  );
}
