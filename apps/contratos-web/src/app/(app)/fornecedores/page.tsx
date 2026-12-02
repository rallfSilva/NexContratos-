import { PERSON_TYPES, SUPPLIER_STATUS, type SupplierList } from '@nexmind/contracts';
import {
  Badge,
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
import { Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Fornecedores · NexContratos' };

const PAGE = 25;

export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<{ busca?: string; situacao?: string; pagina?: string }>;
}) {
  const { busca = '', situacao = '', pagina = '1' } = await searchParams;
  const page = Math.max(1, Number.parseInt(pagina, 10) || 1);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String((page - 1) * PAGE) });
  if (busca) qs.set('busca', busca);
  if (situacao in SUPPLIER_STATUS) qs.set('situacao', situacao);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<SupplierList>(`/v1/suppliers?${qs}`)),
  ]);
  const hrefFor = (p: number) => {
    const q = new URLSearchParams({
      ...(busca ? { busca } : {}),
      ...(situacao ? { situacao } : {}),
    });
    q.set('pagina', String(p));
    return `/fornecedores?${q}`;
  };

  return (
    <>
      <PageHeader
        title="Fornecedores"
        description="Empresas e pessoas contratadas pelo órgão."
        action={
          can(me, 'contracts:supplier:create') ? (
            <Link href="/fornecedores/novo" className={buttonClass('primary')}>
              Novo fornecedor
            </Link>
          ) : null
        }
      />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Buscar por nome ou documento" htmlFor="busca">
          <input id="busca" name="busca" defaultValue={busca} className={inputClass} />
        </Field>
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(SUPPLIER_STATUS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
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
            <EmptyState
              title="Nenhum fornecedor encontrado"
              description={
                busca || situacao
                  ? 'Ajuste a busca ou o filtro de situação.'
                  : 'Os fornecedores cadastrados aparecem aqui.'
              }
            />
          ) : (
            <>
              <Table>
                <caption className="sr-only">Fornecedores do órgão</caption>
                <thead>
                  <tr>
                    <Th>Fornecedor</Th>
                    <Th>Documento</Th>
                    <Th>Município</Th>
                    <Th>Contratos vigentes</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.items.map((s) => (
                    <tr key={s.id}>
                      <Td>
                        <Link
                          href={`/fornecedores/${s.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {s.name}
                        </Link>
                        {s.tradeName ? (
                          <p className="text-xs text-fg-muted">{s.tradeName}</p>
                        ) : null}
                      </Td>
                      <Td>
                        <span className="tabular-nums">{s.document}</span>
                        <p className="text-xs text-fg-muted">{PERSON_TYPES[s.personType]}</p>
                      </Td>
                      <Td>{s.city ? `${s.city}${s.uf ? `/${s.uf}` : ''}` : '—'}</Td>
                      <Td className="tabular-nums">{s.activeContracts}</Td>
                      <Td>
                        <Badge tone={s.status === 'active' ? 'ok' : 'neutral'}>
                          {SUPPLIER_STATUS[s.status]}
                        </Badge>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="border-t border-line p-4">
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
