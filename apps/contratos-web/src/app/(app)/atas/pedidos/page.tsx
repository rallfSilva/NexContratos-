import {
  PR_REQUEST_STATUSES,
  PR_REQUEST_TRACKS,
  PR_WORKFLOW_STEPS,
  type PrRequestListResult,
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
import { PR_REQUEST_STATUS_TONE } from '@/lib/atas-ui';
import { formatDay } from '@/lib/contracts-ui';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Pedidos das atas · NexContratos' };

const PAGE = 25;
const GROUPS = {
  abertos: 'Em andamento',
  aguardando_decisao: 'Aguardando decisão',
  autorizadas: 'Autorizadas sem contrato',
  a_vencer: 'Prazo para contratar a vencer',
  concluidos: 'Concluídos',
} as const;

type Params = { grupo?: string; tipo?: string; busca?: string; pagina?: string };

export default async function RequestsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:price_registration:read')) return <Denied />;
  const grupo = params.grupo && params.grupo in GROUPS ? params.grupo : 'abertos';
  const tipo = params.tipo && params.tipo in PR_REQUEST_TRACKS ? params.tipo : '';
  const busca = params.busca ?? '';
  const page = Math.max(1, Number.parseInt(params.pagina ?? '1', 10) || 1);
  const qs = new URLSearchParams({ group: grupo, page: String(page), pageSize: String(PAGE) });
  if (tipo) qs.set('track', tipo);
  if (busca) qs.set('q', busca);
  const result = await load(() => api<PrRequestListResult>(`/v1/pr-requests?${qs}`));
  const keep = { grupo, tipo, busca };

  return (
    <>
      <Breadcrumb
        items={[{ label: 'Atas de registro de preços', href: '/atas' }, { label: 'Pedidos' }]}
      />
      <PageHeader
        title="Pedidos das atas"
        description="Adesões, remanejamentos, revisões de preço e cancelamentos, com a etapa e o prazo de cada um."
      />
      <nav aria-label="Grupos de pedidos" className="mb-4 overflow-x-auto border-b border-line">
        <ul className="flex gap-1 text-sm">
          {Object.entries(GROUPS).map(([g, label]) => (
            <li key={g}>
              <Link
                href={listHref('/atas/pedidos', keep, { grupo: g, pagina: undefined })}
                aria-current={g === grupo ? 'page' : undefined}
                className={`inline-block border-b-2 px-3 py-2 whitespace-nowrap ${
                  g === grupo
                    ? 'border-primary font-medium text-fg'
                    : 'border-transparent text-fg-muted hover:text-fg'
                }`}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <input type="hidden" name="grupo" value={grupo} />
        <Field label="Buscar" htmlFor="busca">
          <input id="busca" name="busca" defaultValue={busca} className={inputClass} />
        </Field>
        <Field label="Tipo" htmlFor="tipo">
          <select id="tipo" name="tipo" defaultValue={tipo} className={inputClass}>
            <option value="">Todos</option>
            {Object.entries(PR_REQUEST_TRACKS).map(([k, l]) => (
              <option key={k} value={k}>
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
            <EmptyState
              title="Nenhum pedido neste grupo"
              description="Os pedidos nascem na página da ata, na aba Pedidos."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table data-testid="requests-list">
                  <caption className="sr-only">Pedidos das atas</caption>
                  <thead>
                    <tr>
                      <Th>Pedido</Th>
                      <Th>Ata</Th>
                      <Th>Órgão</Th>
                      <Th>Etapa</Th>
                      <Th>Prazo</Th>
                      <Th>Situação</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.data.items.map((r) => (
                      <tr key={r.id}>
                        <Td>
                          <Link
                            href={`/atas/pedidos/${r.id}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {PR_REQUEST_TRACKS[r.track]} {r.number}/{r.year}
                          </Link>
                          <p className="line-clamp-1 text-xs text-fg-subtle">{r.description}</p>
                        </Td>
                        <Td>
                          <Link
                            href={`/atas/${r.priceRegistration.id}`}
                            className="text-primary hover:underline"
                          >
                            Ata {r.priceRegistration.number}
                          </Link>
                        </Td>
                        <Td>{r.partyName ?? '—'}</Td>
                        <Td>{r.currentStep ? PR_WORKFLOW_STEPS[r.currentStep] : '—'}</Td>
                        <Td className="tabular-nums">
                          {r.expiresOn ? (
                            <>contratar até {formatDay(r.expiresOn)}</>
                          ) : r.stepDueOn ? (
                            <span className={r.overdue ? 'font-medium text-critical-fg' : ''}>
                              {formatDay(r.stepDueOn)}
                              {r.overdue ? ' (atrasado)' : ''}
                            </span>
                          ) : (
                            '—'
                          )}
                        </Td>
                        <Td>
                          <Badge tone={PR_REQUEST_STATUS_TONE[r.status]}>
                            {PR_REQUEST_STATUSES[r.status]}
                          </Badge>
                          {r.impediments > 0 ? (
                            <p className="text-xs text-warn-fg">
                              {r.impediments} impedimento(s)
                            </p>
                          ) : null}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
                <p className="text-sm text-fg-muted">
                  {result.data.total} pedido{result.data.total === 1 ? '' : 's'}
                </p>
                <Pagination
                  page={page}
                  pageCount={Math.ceil(result.data.total / PAGE)}
                  hrefFor={(p) => listHref('/atas/pedidos', keep, { pagina: String(p) })}
                />
              </div>
            </>
          )}
        </Card>
      )}
    </>
  );
}
