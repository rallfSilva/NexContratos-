import {
  DOCUMENT_ACCESS_LEVELS,
  DOCUMENT_LIFECYCLE_STATUSES,
  DOCUMENT_REVIEW_STATUSES,
  DOCUMENT_SOURCES,
  DOCUMENT_VALIDITY,
  type AiDocumentSearchResult,
  type DocumentCategory,
  type DocumentSummary,
  type Page,
} from '@nexmind/contracts';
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
import { Breadcrumb, Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { DOC_READ, REVIEW_TONE, VALIDITY_TONE } from '@/lib/documents-ui';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Repositório de documentos · NexContratos' };

const PAGE = 25;

type Params = {
  busca?: string;
  /** `sentido`: busca por sentido do NexMind AI. */
  modo?: string;
  origem?: string;
  categoria?: string;
  tipo?: string;
  analise?: string;
  ciclo?: string;
  validade?: string;
  acesso?: string;
  etiqueta?: string;
  competencia?: string;
  de?: string;
  ate?: string;
  versoes?: string;
  ordem?: string;
  pagina?: string;
};

const SORTS: Record<string, [string, string, string]> = {
  recentes: ['received_on', 'desc', 'Recebidos mais recentes'],
  titulo: ['title', 'asc', 'Título (A a Z)'],
  validade: ['valid_until', 'asc', 'Validade mais próxima'],
  protocolo: ['protocol', 'desc', 'Protocolo'],
  data: ['document_date', 'desc', 'Data do documento'],
};

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

/**
 * Repositório e pesquisa avançada (fase 10, telas 2 e 4): filtros do índice, pesquisa no texto
 * extraído com trecho e paginação. Só aparece o que o perfil pode ler; documentos restritos ou
 * sigilosos sem acesso não aparecem nem na contagem.
 */
export default async function RepositoryPage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, DOC_READ)) return <Denied />;
  const page = Math.max(1, Number.parseInt(p.pagina ?? '1', 10) || 1);
  const sort = SORTS[p.ordem ?? ''] ?? SORTS.recentes!;
  const qs = new URLSearchParams({
    page: String(page),
    pageSize: String(PAGE),
    sort: sort[0],
    dir: sort[1],
  });
  const set = (key: string, value: string | undefined, ok: (v: string) => boolean) => {
    if (value && ok(value)) qs.set(key, value);
  };
  set('q', p.busca?.trim(), (v) => v.length <= 200);
  set('source', p.origem, (v) => v in DOCUMENT_SOURCES);
  set('categoryId', p.categoria, isUuid);
  set('kind', p.tipo?.trim(), (v) => v.length <= 60);
  set('reviewStatus', p.analise, (v) => v in DOCUMENT_REVIEW_STATUSES);
  set('lifecycle', p.ciclo, (v) => v in DOCUMENT_LIFECYCLE_STATUSES);
  set('validity', p.validade, (v) => v in DOCUMENT_VALIDITY);
  set('accessLevel', p.acesso, (v) => v in DOCUMENT_ACCESS_LEVELS);
  set('tag', p.etiqueta?.trim().toLowerCase(), (v) => v.length >= 2 && v.length <= 40);
  set('competence', p.competencia, (v) => /^\d{4}-\d{2}$/.test(v));
  set('from', p.de, isDate);
  set('to', p.ate, isDate);
  if (p.versoes === 'sim') qs.set('versions', 'true');

  // Busca por sentido (NexMind AI): mesmos filtros principais, sempre dentro do alcance da pessoa.
  const aiAvailable = can(me, 'contracts:ai:use') && me.modules.includes('contracts.ai');
  const busca = p.busca?.trim() ?? '';
  const semantic = aiAvailable && p.modo === 'sentido' && busca.length >= 3;
  const sqs = new URLSearchParams({ q: busca.slice(0, 500), limit: '20' });
  for (const [from, to] of [
    ['source', 'origem'],
    ['categoryId', 'categoria'],
    ['kind', 'tipo'],
    ['from', 'de'],
    ['to', 'ate'],
  ] as const) {
    const v = qs.get(from);
    if (v && p[to]) sqs.set(from, v);
  }

  const [result, categories, semanticResult] = await Promise.all([
    load(() => api<Page<DocumentSummary>>(`/v1/documents?${qs}`)),
    load(() => api<{ items: DocumentCategory[] }>('/v1/document-categories')),
    semantic
      ? load(() => api<AiDocumentSearchResult>(`/v1/ai/documents/search?${sqs}`))
      : Promise.resolve(null),
  ]);
  const keep: Params = { ...p, pagina: undefined };
  const hrefFor = (n: number) => listHref('/documentos/repositorio', keep, { pagina: String(n) });
  const filtered = Object.entries(keep).some(([k, v]) => v && k !== 'ordem');
  const select = (
    id: keyof Params,
    label: string,
    options: Record<string, string>,
    all = 'Todos',
  ) => (
    <Field label={label} htmlFor={id}>
      <select id={id} name={id} defaultValue={p[id] ?? ''} className={inputClass}>
        <option value="">{all}</option>
        {Object.entries(options).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <>
      <Breadcrumb
        items={[{ label: 'Gestão documental', href: '/documentos' }, { label: 'Repositório' }]}
      />
      <PageHeader
        title="Repositório de documentos"
        description="Pesquise no título, no número, no protocolo e no texto extraído dos arquivos. CPFs aparecem mascarados nos trechos."
      />
      <form method="get" role="search" className="mb-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Pesquisar" htmlFor="busca">
            <input
              id="busca"
              name="busca"
              defaultValue={p.busca ?? ''}
              className={`${inputClass} w-80`}
              placeholder="Ex.: certidão FGTS, 014/2026, CNPJ"
            />
          </Field>
          {aiAvailable ? (
            <Field label="Tipo de pesquisa" htmlFor="modo">
              <select id="modo" name="modo" defaultValue={p.modo ?? ''} className={inputClass}>
                <option value="">Por palavras</option>
                <option value="sentido">Por sentido (NexMind AI)</option>
              </select>
            </Field>
          ) : null}
          {select('origem', 'Módulo de origem', DOCUMENT_SOURCES)}
          {select(
            'categoria',
            'Categoria',
            Object.fromEntries((categories.data?.items ?? []).map((c) => [c.id, c.name])),
            'Todas',
          )}
          {select('validade', 'Validade', DOCUMENT_VALIDITY, 'Qualquer')}
          {select('analise', 'Análise', DOCUMENT_REVIEW_STATUSES, 'Qualquer')}
        </div>
        <details className="rounded-md border border-line p-3" open={filtered}>
          <summary className="cursor-pointer text-sm font-medium text-fg">
            Pesquisa avançada
          </summary>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            {select('ciclo', 'Situação', DOCUMENT_LIFECYCLE_STATUSES, 'Qualquer')}
            {select('acesso', 'Nível de acesso', DOCUMENT_ACCESS_LEVELS, 'Qualquer')}
            <Field label="Tipo (código)" htmlFor="tipo">
              <input id="tipo" name="tipo" defaultValue={p.tipo ?? ''} className={inputClass} />
            </Field>
            <Field label="Etiqueta" htmlFor="etiqueta">
              <input
                id="etiqueta"
                name="etiqueta"
                defaultValue={p.etiqueta ?? ''}
                className={inputClass}
              />
            </Field>
            <Field label="Competência (AAAA-MM)" htmlFor="competencia">
              <input
                id="competencia"
                name="competencia"
                type="month"
                defaultValue={p.competencia ?? ''}
                className={inputClass}
              />
            </Field>
            <Field label="Recebido de" htmlFor="de">
              <input
                id="de"
                name="de"
                type="date"
                defaultValue={p.de ?? ''}
                className={inputClass}
              />
            </Field>
            <Field label="até" htmlFor="ate">
              <input
                id="ate"
                name="ate"
                type="date"
                defaultValue={p.ate ?? ''}
                className={inputClass}
              />
            </Field>
            <Field label="Versões" htmlFor="versoes">
              <select
                id="versoes"
                name="versoes"
                defaultValue={p.versoes ?? ''}
                className={inputClass}
              >
                <option value="">Só a vigente</option>
                <option value="sim">Incluir substituídas e canceladas</option>
              </select>
            </Field>
            <Field label="Ordenar por" htmlFor="ordem">
              <select id="ordem" name="ordem" defaultValue={p.ordem ?? ''} className={inputClass}>
                {Object.entries(SORTS).map(([k, [, , l]]) => (
                  <option key={k} value={k === 'recentes' ? '' : k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </details>
        <div className="flex gap-2">
          <button type="submit" className={buttonClass('secondary')}>
            Pesquisar
          </button>
          {filtered ? (
            <Link href="/documentos/repositorio" className={buttonClass('ghost')}>
              Limpar
            </Link>
          ) : null}
        </div>
      </form>

      {semanticResult ? (
        <SemanticResults result={semanticResult} />
      ) : result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhum documento encontrado"
              description={filtered ? 'Ajuste a pesquisa ou os filtros.' : undefined}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table data-testid="docs-list">
                  <caption className="sr-only">Documentos</caption>
                  <thead>
                    <tr>
                      <Th>Documento</Th>
                      <Th>Origem</Th>
                      <Th>Categoria</Th>
                      <Th>Validade</Th>
                      <Th>Análise</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.data.items.map((d) => (
                      <tr key={d.id}>
                        <Td className="max-w-lg">
                          <Link
                            href={`/documentos/${d.id}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {d.title}
                          </Link>
                          <p className="text-xs text-fg-muted">
                            {d.protocol}
                            {d.documentNumber ? ` · nº ${d.documentNumber}` : ''}
                            {d.version > 1 ? ` · versão ${d.version}` : ''}
                            {!d.isCurrent ? ' · versão anterior' : ''}
                            {d.accessLevel !== 'interno'
                              ? ` · ${DOCUMENT_ACCESS_LEVELS[d.accessLevel].toLowerCase()}`
                              : ''}
                          </p>
                          {d.snippet ? (
                            <p className="mt-1 text-xs text-fg-subtle">…{d.snippet}…</p>
                          ) : null}
                        </Td>
                        <Td>
                          {DOCUMENT_SOURCES[d.source]}
                          {d.contract ? (
                            <p className="text-xs text-fg-muted">contrato {d.contract.number}</p>
                          ) : d.supplier ? (
                            <p className="text-xs text-fg-muted">{d.supplier.name}</p>
                          ) : d.priceRegistration ? (
                            <p className="text-xs text-fg-muted">
                              ata {d.priceRegistration.number}
                            </p>
                          ) : null}
                        </Td>
                        <Td>{d.category?.name ?? '—'}</Td>
                        <Td>
                          <Badge tone={VALIDITY_TONE[d.validity]}>
                            {DOCUMENT_VALIDITY[d.validity]}
                          </Badge>
                          {d.validUntil ? (
                            <p className="text-xs text-fg-muted">{formatDay(d.validUntil)}</p>
                          ) : null}
                        </Td>
                        <Td>
                          <Badge tone={REVIEW_TONE[d.reviewStatus]}>
                            {DOCUMENT_REVIEW_STATUSES[d.reviewStatus]}
                          </Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
                <p className="text-sm text-fg-muted">
                  {result.data.total} documento{result.data.total === 1 ? '' : 's'}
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

function SemanticResults({
  result,
}: {
  result: Awaited<ReturnType<typeof load<AiDocumentSearchResult>>>;
}) {
  if (result.error) return <Problem error={result.error} />;
  const r = result.data;
  return (
    <Card>
      <div className="border-b border-line px-5 py-3 text-sm text-fg-muted">
        {r.mode === 'sentido'
          ? 'Resultados por sentido, com os trechos mais próximos da pesquisa. Confira sempre no documento.'
          : r.notice}
      </div>
      {r.items.length === 0 ? (
        <EmptyState
          title="Nenhum trecho encontrado"
          description="Tente outras palavras ou tire filtros. Documentos sem texto extraído não entram nesta busca."
        />
      ) : (
        <ul className="divide-y divide-line" data-testid="semantic-results">
          {r.items.map((d) => (
            <li key={d.documentId} className="space-y-2 p-5">
              <div>
                <Link
                  href={`/documentos/${d.documentId}`}
                  className="font-medium text-primary hover:underline"
                >
                  {d.title}
                </Link>
                <p className="text-xs text-fg-muted">
                  {d.protocol}
                  {d.documentDate ? ` · ${formatDay(d.documentDate)}` : ''}
                  {d.accessLevel !== 'interno'
                    ? ` · ${DOCUMENT_ACCESS_LEVELS[d.accessLevel].toLowerCase()}`
                    : ''}
                </p>
              </div>
              {d.passages.map((x) => (
                <blockquote
                  key={x.chunkId}
                  className="border-l-2 border-line pl-3 text-sm text-fg-subtle"
                >
                  {x.pageStart ? (
                    <span className="mr-1 text-xs font-medium text-fg-muted">
                      {x.pageEnd && x.pageEnd !== x.pageStart
                        ? `pp. ${x.pageStart}–${x.pageEnd}`
                        : `p. ${x.pageStart}`}
                    </span>
                  ) : null}
                  {x.excerpt}
                </blockquote>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
