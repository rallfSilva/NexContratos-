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
} from '@nexmind/ui';
import { Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { SortHeader } from '@/components/sort-header';
import { api } from '@/lib/api';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Fornecedores · NexContratos' };

const PAGE = 25;
const SORTS = ['nome', 'documento', 'cidade', 'contratos', 'situacao'];
const CERTIFICATES: Record<string, string> = {
  vencidas: 'Com certidão vencida',
  a_vencer: 'Com certidão a vencer',
};

type Params = {
  busca?: string;
  situacao?: string;
  certidoes?: string;
  ordem?: string;
  direcao?: string;
  pagina?: string;
};

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const { busca = '', situacao = '', certidoes = '' } = params;
  const ordem = SORTS.includes(params.ordem ?? '') ? params.ordem! : 'nome';
  const direcao = params.direcao === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number.parseInt(params.pagina ?? '1', 10) || 1);

  const qs = new URLSearchParams({
    limit: String(PAGE),
    offset: String((page - 1) * PAGE),
    ordem,
    direcao,
  });
  if (busca) qs.set('busca', busca);
  if (situacao in SUPPLIER_STATUS) qs.set('situacao', situacao);
  if (certidoes in CERTIFICATES) qs.set('certidoes', certidoes);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<SupplierList>(`/v1/suppliers?${qs}`)),
  ]);
  const keep = { busca, situacao, certidoes, ordem, direcao };
  const hrefFor = (p: number) => listHref('/fornecedores', keep, { pagina: String(p) });
  const sortHref = (s: string, d: 'asc' | 'desc') =>
    listHref('/fornecedores', keep, { ordem: s, direcao: d, pagina: undefined });
  const filtered = Boolean(busca || situacao || certidoes);
  const sortProps = { sort: ordem, dir: direcao as 'asc' | 'desc', hrefFor: sortHref };

  return (
    <>
      <PageHeader
        title="Fornecedores"
        description="Empresas e pessoas contratadas pelo órgão, com documentos e certidões de regularidade."
        action={
          can(me, 'contracts:supplier:create') ? (
            <Link href="/fornecedores/novo" className={buttonClass('primary')}>
              Novo fornecedor
            </Link>
          ) : null
        }
      />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <input type="hidden" name="ordem" value={ordem} />
        <input type="hidden" name="direcao" value={direcao} />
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
        <Field label="Certidões" htmlFor="certidoes">
          <select id="certidoes" name="certidoes" defaultValue={certidoes} className={inputClass}>
            <option value="">Qualquer situação</option>
            {Object.entries(CERTIFICATES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
        {filtered ? (
          <Link href="/fornecedores" className={buttonClass('ghost')}>
            Limpar
          </Link>
        ) : null}
      </form>

      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhum fornecedor encontrado"
              description={
                filtered
                  ? 'Ajuste a busca ou os filtros.'
                  : 'Os fornecedores cadastrados aparecem aqui.'
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <caption className="sr-only">Fornecedores do órgão</caption>
                  <thead>
                    <tr>
                      <SortHeader label="Fornecedor" column="nome" {...sortProps} />
                      <SortHeader label="Documento" column="documento" {...sortProps} />
                      <SortHeader label="Município" column="cidade" {...sortProps} />
                      <SortHeader label="Contratos vigentes" column="contratos" {...sortProps} />
                      <SortHeader label="Situação" column="situacao" {...sortProps} />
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
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
                <p className="text-sm text-fg-muted">
                  {result.data.total} fornecedor{result.data.total === 1 ? '' : 'es'}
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
