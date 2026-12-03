import {
  BIDDING_MODALITIES,
  CONTRACT_LIST_STATUS,
  type ContractClassifications,
  type ContractList,
  type Organization,
  type OrgUnit,
  PROCUREMENT_ORIGINS,
  type SupplierList,
} from '@nexmind/contracts';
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

/** Filtros aceitos na URL (os mesmos nomes da API). */
const FILTERS = [
  'busca',
  'situacao',
  'exercicio',
  'entidade',
  'secretaria',
  'unidade',
  'fornecedor',
  'categoria',
  'origem',
  'modalidade',
  'vigenciaDe',
  'vigenciaAte',
  'valorMin',
  'valorMax',
  'vencendo',
] as const;
type Filter = (typeof FILTERS)[number];
/** Filtros que ficam no bloco "mais filtros" (abre sozinho quando algum está em uso). */
const ADVANCED: Filter[] = [
  'entidade',
  'unidade',
  'fornecedor',
  'categoria',
  'origem',
  'modalidade',
  'vigenciaDe',
  'vigenciaAte',
  'valorMin',
  'valorMax',
];

/** "1.250,50" ou "1250.50" → "1250.50" (a API recebe decimal com ponto). */
const toDecimal = (raw: string) => {
  const v = raw.replace(/\s|R\$/g, '');
  return v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
};

export default async function ContractsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const raw = await searchParams;
  const f = Object.fromEntries(FILTERS.map((k) => [k, (raw[k] ?? '').trim()])) as Record<
    Filter,
    string
  >;
  const sort = raw.ordem ?? '';
  const dir: 'asc' | 'desc' = raw.direcao === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number.parseInt(raw.pagina ?? '1', 10) || 1);

  const apiQuery = new URLSearchParams();
  for (const k of FILTERS) {
    if (!f[k]) continue;
    apiQuery.set(k, k === 'valorMin' || k === 'valorMax' ? toDecimal(f[k]) : f[k]);
  }
  if (sort) {
    apiQuery.set('ordem', sort);
    apiQuery.set('direcao', dir);
  }
  const listQuery = new URLSearchParams(apiQuery);
  listQuery.set('limit', String(PAGE));
  listQuery.set('offset', String((page - 1) * PAGE));

  const [me, result, orgs, units, suppliers, classes] = await Promise.all([
    getMe(),
    load(() => api<ContractList>(`/v1/contracts?${listQuery}`)),
    load(() => api<{ items: Organization[] }>('/v1/organizations')),
    load(() => api<{ items: OrgUnit[] }>('/v1/org-units?status=active')),
    load(() => api<SupplierList>('/v1/suppliers?limit=200')),
    load(() => api<ContractClassifications>('/v1/contract-classifications')),
  ]);
  const secretariats = (units.data?.items ?? []).filter((u) => u.kind === 'secretaria');

  /** Link que mantém os filtros atuais e troca só o que for informado. */
  const hrefWith = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const k of FILTERS) if (f[k]) q.set(k, f[k]);
    if (sort) {
      q.set('ordem', sort);
      q.set('direcao', dir);
    }
    for (const [k, v] of Object.entries(patch)) {
      if (v) q.set(k, v);
      else q.delete(k);
    }
    const s = q.toString();
    return s ? `/contratos?${s}` : '/contratos';
  };
  const filtered = FILTERS.some((k) => f[k]);
  const advancedOpen = ADVANCED.some((k) => f[k]);
  const note = result.data ? SCOPE_NOTE[result.data.scope] : null;
  const showValueFilter = can(me, 'contracts:contract:value_read');

  const select = (name: Filter, label: string, options: [string, string][], empty = 'Todas') => (
    <Field label={label} htmlFor={name}>
      <select id={name} name={name} defaultValue={f[name]} className={inputClass}>
        <option value="">{empty}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <>
      <PageHeader
        title="Contratos"
        description={note ?? 'Contratos do órgão, de todas as entidades.'}
        action={
          <div className="flex flex-wrap gap-2">
            {can(me, 'contracts:contract:export') ? (
              <a
                href={`/contratos/exportar${apiQuery.size ? `?${apiQuery}` : ''}`}
                className={buttonClass('secondary')}
              >
                Exportar CSV
              </a>
            ) : null}
            {can(me, 'contracts:contract:create') ? (
              <Link href="/contratos/novo" className={buttonClass('primary')}>
                Novo contrato
              </Link>
            ) : null}
          </div>
        }
      />

      <form method="get" className="mb-4 space-y-3" role="search" aria-label="Filtrar contratos">
        {sort ? (
          <>
            <input type="hidden" name="ordem" value={sort} />
            <input type="hidden" name="direcao" value={dir} />
          </>
        ) : null}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Número, objeto, processo, fornecedor ou CNPJ" htmlFor="busca">
            <input id="busca" name="busca" defaultValue={f.busca} className={inputClass} />
          </Field>
          {select('situacao', 'Situação', Object.entries(CONTRACT_LIST_STATUS))}
          <Field label="Exercício" htmlFor="exercicio">
            <input
              id="exercicio"
              name="exercicio"
              inputMode="numeric"
              defaultValue={f.exercicio}
              className={`${inputClass} w-28`}
            />
          </Field>
          {select(
            'secretaria',
            'Secretaria',
            secretariats.map((u) => [u.id, u.acronym ? `${u.acronym} · ${u.name}` : u.name]),
          )}
          {select(
            'vencendo',
            'Vigentes que vencem em',
            (WINDOWS.includes(f.vencendo) || !f.vencendo ? WINDOWS : [...WINDOWS, f.vencendo]).map(
              (d) => [d, `até ${d} dias`],
            ),
            'Qualquer prazo',
          )}
        </div>
        <details open={advancedOpen} className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-medium text-fg">Mais filtros</summary>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            {select(
              'entidade',
              'Entidade',
              (orgs.data?.items ?? []).map((o) => [o.id, o.name]),
            )}
            {select(
              'unidade',
              'Unidade (com subunidades)',
              (units.data?.items ?? []).map((u) => [
                u.id,
                u.acronym ? `${u.acronym} · ${u.name}` : u.name,
              ]),
            )}
            {select(
              'fornecedor',
              'Fornecedor',
              (suppliers.data?.items ?? []).map((s) => [s.id, s.name]),
              'Todos',
            )}
            {select(
              'categoria',
              'Categoria',
              (classes.data?.categories ?? []).map((c) => [c.id, c.name]),
            )}
            {select('origem', 'Origem', Object.entries(PROCUREMENT_ORIGINS))}
            {select('modalidade', 'Modalidade', Object.entries(BIDDING_MODALITIES))}
            <Field label="Vigência a partir de" htmlFor="vigenciaDe">
              <input
                id="vigenciaDe"
                name="vigenciaDe"
                type="date"
                defaultValue={f.vigenciaDe}
                className={inputClass}
              />
            </Field>
            <Field label="Vigência até" htmlFor="vigenciaAte">
              <input
                id="vigenciaAte"
                name="vigenciaAte"
                type="date"
                defaultValue={f.vigenciaAte}
                className={inputClass}
              />
            </Field>
            {showValueFilter ? (
              <>
                <Field label="Valor vigente mínimo (R$)" htmlFor="valorMin">
                  <input
                    id="valorMin"
                    name="valorMin"
                    inputMode="decimal"
                    defaultValue={f.valorMin}
                    className={`${inputClass} w-40`}
                  />
                </Field>
                <Field label="Valor vigente máximo (R$)" htmlFor="valorMax">
                  <input
                    id="valorMax"
                    name="valorMax"
                    inputMode="decimal"
                    defaultValue={f.valorMax}
                    className={`${inputClass} w-40`}
                  />
                </Field>
              </>
            ) : null}
          </div>
        </details>
        <div className="flex gap-2">
          <button type="submit" className={buttonClass('secondary')}>
            Filtrar
          </button>
          {filtered ? (
            <Link href="/contratos" className={buttonClass('ghost')}>
              Limpar filtros
            </Link>
          ) : null}
        </div>
      </form>

      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhum contrato encontrado"
              description={
                filtered
                  ? 'Ajuste a busca ou os filtros.'
                  : 'Os contratos registrados aparecem aqui.'
              }
            />
          ) : (
            <>
              <ContractTable
                items={result.data.items}
                caption="Contratos do órgão"
                sort={{
                  sort,
                  dir,
                  hrefFor: (s, d) => hrefWith({ ordem: s, direcao: d, pagina: undefined }),
                }}
              />
              <div className="flex items-center justify-between gap-3 border-t border-line p-4">
                <p className="text-sm text-fg-muted">
                  {result.data.total} contrato{result.data.total === 1 ? '' : 's'}
                </p>
                <Pagination
                  page={page}
                  pageCount={Math.ceil(result.data.total / PAGE)}
                  hrefFor={(p) => hrefWith({ pagina: String(p) })}
                />
              </div>
            </>
          )}
        </Card>
      )}
    </>
  );
}
