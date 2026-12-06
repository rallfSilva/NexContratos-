import {
  DOCUMENT_FINAL_DESTINATIONS,
  type DocumentRetentionRow,
  type Page,
  RETENTION_BLOCKERS,
  RETENTION_LISTING_STATUSES,
  type RetentionListingSummary,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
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
import { DOC_RETENTION } from '@/lib/documents-ui';
import { formatDateTime } from '@/lib/format';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Guarda e eliminação · NexContratos' };

const PAGE = 25;

/**
 * Guarda e eliminação: situação de cada documento na tabela de temporalidade (elegível ou o
 * motivo do bloqueio) e as listagens de eliminação. A eliminação física não existe no sistema:
 * a listagem aprovada só registra a decisão.
 */
export default async function RetentionPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string; pagina?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, DOC_RETENTION)) return <Denied />;
  const page = Math.max(1, Number.parseInt(p.pagina ?? '1', 10) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE) });
  const situacao = p.situacao ?? '';
  if (situacao === 'elegivel' || situacao in RETENTION_BLOCKERS) qs.set('situation', situacao);
  const [rows, listings] = await Promise.all([
    load(() => api<Page<DocumentRetentionRow>>(`/v1/document-retention?${qs}`)),
    load(() => api<{ items: RetentionListingSummary[] }>('/v1/retention-listings')),
  ]);
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Gestão documental', href: '/documentos' },
          { label: 'Guarda e eliminação' },
        ]}
      />
      <PageHeader
        title="Guarda e eliminação"
        description="Quando cada documento cumpre a guarda e o que ainda impede a eliminação (contrato vigente, contas não julgadas, guarda permanente). Nenhum arquivo é apagado pelo sistema."
      />
      <Card className="mb-6">
        <CardHeader title="Listagens de eliminação" />
        {listings.error ? (
          <Problem error={listings.error} />
        ) : listings.data.items.length === 0 ? (
          <EmptyState title="Nenhuma listagem" />
        ) : (
          <ul className="divide-y divide-line">
            {listings.data.items.map((l) => (
              <li key={l.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div>
                  <p className="font-medium">
                    {l.number} · {l.description}
                  </p>
                  <p className="text-sm text-fg-muted">
                    {l.items} documento(s) · criada em {formatDateTime(l.createdAt)}
                    {l.decidedOn
                      ? ` · decidida em ${formatDay(l.decidedOn)} (${l.decisionReference})`
                      : ''}
                  </p>
                </div>
                <Badge
                  tone={
                    l.status === 'aprovada' ? 'ok' : l.status === 'submetida' ? 'info' : 'neutral'
                  }
                >
                  {RETENTION_LISTING_STATUSES[l.status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            <option value="elegivel">Elegível para eliminação</option>
            {Object.entries(RETENTION_BLOCKERS).map(([k, l]) => (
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
      {rows.error ? (
        <Problem error={rows.error} />
      ) : (
        <Card>
          {rows.data.items.length === 0 ? (
            <EmptyState title="Nenhum documento nesta situação" />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <thead>
                    <tr>
                      <Th>Documento</Th>
                      <Th>Categoria</Th>
                      <Th>Destinação</Th>
                      <Th>Contagem desde</Th>
                      <Th>Elegível em</Th>
                      <Th>Situação</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.data.items.map((r) => (
                      <tr key={r.document.id}>
                        <Td>
                          <Link
                            href={`/documentos/${r.document.id}`}
                            className="text-primary hover:underline"
                          >
                            {r.document.title}
                          </Link>
                          <p className="text-xs text-fg-muted">{r.document.protocol}</p>
                        </Td>
                        <Td>{r.document.category?.name ?? '—'}</Td>
                        <Td>
                          {r.finalDestination
                            ? DOCUMENT_FINAL_DESTINATIONS[r.finalDestination]
                            : '—'}
                        </Td>
                        <Td>{formatDay(r.baseDate)}</Td>
                        <Td>{formatDay(r.eligibleOn)}</Td>
                        <Td>
                          {r.blocker ? (
                            <Badge tone="neutral">{RETENTION_BLOCKERS[r.blocker]}</Badge>
                          ) : (
                            <Badge tone="warn">Elegível</Badge>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
              <div className="flex justify-end border-t border-line p-4">
                <Pagination
                  page={page}
                  pageCount={Math.ceil(rows.data.total / PAGE)}
                  hrefFor={(n) =>
                    listHref('/documentos/temporalidade', { situacao }, { pagina: String(n) })
                  }
                />
              </div>
            </>
          )}
        </Card>
      )}
    </>
  );
}
