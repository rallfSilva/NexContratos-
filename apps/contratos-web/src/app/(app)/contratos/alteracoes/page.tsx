import {
  CHANGE_STATUSES,
  CHANGE_TRACKS,
  type ChangeListResult,
  type ChangeOverview,
  WORKFLOW_STEPS,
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
  Stat,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Breadcrumb, Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import {
  CHANGE_GROUPS,
  CHANGE_STATUS_TONE,
  type ChangeGroup,
  changeLabel,
  money,
} from '@/lib/changes-ui';
import { formatDay } from '@/lib/contracts-ui';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Alterações contratuais · NexContratos' };

const PAGE_SIZE = 50;

export default async function ChangesHubPage({
  searchParams,
}: {
  searchParams: Promise<{
    grupo?: string;
    trilha?: string;
    situacao?: string;
    q?: string;
    contrato?: string;
    pagina?: string;
  }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:change:read')) return <Denied />;
  const grupo = p.grupo && p.grupo in CHANGE_GROUPS ? (p.grupo as ChangeGroup) : undefined;
  const trilha = p.trilha && p.trilha in CHANGE_TRACKS ? p.trilha : undefined;
  const situacao = p.situacao && p.situacao in CHANGE_STATUSES ? p.situacao : undefined;
  const contrato = p.contrato && /^[0-9a-f-]{36}$/i.test(p.contrato) ? p.contrato : undefined;
  const q = p.q?.trim().slice(0, 200) || undefined;
  const page = Math.max(1, Number.parseInt(p.pagina ?? '1', 10) || 1);

  const filters = new URLSearchParams();
  if (trilha) filters.set('track', trilha);
  if (contrato) filters.set('contractId', contrato);
  if (q) filters.set('q', q);
  const list = new URLSearchParams(filters);
  if (grupo) list.set('group', grupo);
  if (situacao) list.set('status', situacao);
  list.set('page', String(page));
  list.set('pageSize', String(PAGE_SIZE));

  const [overview, result] = await Promise.all([
    load(() => api<ChangeOverview>(`/v1/contract-changes/overview?${filters}`)),
    load(() => api<ChangeListResult>(`/v1/contract-changes?${list}`)),
  ]);
  const params = { grupo, trilha, situacao, q, contrato };
  const o = overview.data;

  return (
    <>
      <Breadcrumb items={[{ label: 'Gestão contratual' }, { label: 'Alterações contratuais' }]} />
      <PageHeader
        title="Alterações contratuais"
        description="Pedidos de aditivo, apostilamento, reajuste, repactuação e reequilíbrio, da instrução à formalização. O contrato só muda quando o instrumento é formalizado."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/contratos/alteracoes/relatorios" className={buttonClass('ghost')}>
              Relatórios
            </Link>
            <Link href="/contratos/alteracoes/configuracoes" className={buttonClass('ghost')}>
              Configurações
            </Link>
            {can(me, 'contracts:change:request') ? (
              <Link href="/contratos/alteracoes/novo" className={buttonClass('primary')}>
                Novo pedido
              </Link>
            ) : null}
          </div>
        }
      />
      {overview.error ? <Problem error={overview.error} /> : null}
      {o ? (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Stat label="Em andamento" value={String(o.open)} />
            <Stat label="Aguardando decisão" value={String(o.awaitingDecision)} />
            <Stat label="Aguardando formalização" value={String(o.awaitingFormalization)} />
            <Stat
              label="Com etapa atrasada"
              value={String(o.overdue)}
              hint="Prazo da etapa atual vencido"
            />
            <Stat label={`Formalizados em ${o.year}`} value={String(o.formalizedInYear)} />
          </div>
          {o.financialImpact ? (
            <Card className="mb-6">
              <CardHeader
                title={`Impacto financeiro formalizado em ${o.year}`}
                description="Soma dos lançamentos do livro de valores com origem em instrumento formalizado."
              />
              <dl className="grid gap-4 p-5 text-sm sm:grid-cols-3 lg:grid-cols-6">
                {(
                  [
                    ['Acréscimos', o.financialImpact.additions],
                    ['Supressões', o.financialImpact.suppressions],
                    ['Reajustes', o.financialImpact.readjustments],
                    ['Repactuações', o.financialImpact.repactuations],
                    ['Revisões', o.financialImpact.revisions],
                    ['Saldo', o.financialImpact.net],
                  ] as const
                ).map(([label, v]) => (
                  <div key={label}>
                    <dt className="text-fg-muted">{label}</dt>
                    <dd className="mt-0.5 font-medium tabular-nums">{money(v)}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          ) : null}
        </>
      ) : null}

      <nav aria-label="Grupos de pedidos" className="mb-4 overflow-x-auto border-b border-line">
        <ul className="flex gap-1">
          {([undefined, ...Object.keys(CHANGE_GROUPS)] as (ChangeGroup | undefined)[]).map((g) => (
            <li key={g ?? 'todos'}>
              <Link
                href={listHref('/contratos/alteracoes', params, { grupo: g, pagina: undefined })}
                aria-current={g === grupo ? 'page' : undefined}
                className={`inline-block whitespace-nowrap border-b-2 px-3 py-2 text-sm ${
                  g === grupo
                    ? 'border-primary font-medium text-heading'
                    : 'border-transparent text-fg-muted hover:text-fg'
                }`}
              >
                {g ? CHANGE_GROUPS[g] : 'Todos'}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        {grupo ? <input type="hidden" name="grupo" value={grupo} /> : null}
        {contrato ? <input type="hidden" name="contrato" value={contrato} /> : null}
        <Field label="Buscar" htmlFor="q">
          <input
            id="q"
            name="q"
            defaultValue={q ?? ''}
            placeholder="Número, contrato, fornecedor ou descrição"
            className={`${inputClass} sm:min-w-72`}
          />
        </Field>
        <Field label="Trilha" htmlFor="trilha">
          <select id="trilha" name="trilha" defaultValue={trilha ?? ''} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(CHANGE_TRACKS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Situação" htmlFor="situacao">
          <select
            id="situacao"
            name="situacao"
            defaultValue={situacao ?? ''}
            className={inputClass}
          >
            <option value="">Todas</option>
            {Object.entries(CHANGE_STATUSES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
        {contrato ? (
          <Link
            href={listHref('/contratos/alteracoes', params, { contrato: undefined })}
            className={buttonClass('ghost')}
          >
            Ver todos os contratos
          </Link>
        ) : null}
      </form>

      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhum pedido encontrado"
              description="Mude os filtros ou registre um novo pedido a partir do contrato."
            />
          ) : (
            <Table>
              <caption className="sr-only">Pedidos de alteração</caption>
              <thead>
                <tr>
                  <Th>Pedido</Th>
                  <Th>Contrato</Th>
                  <Th>Tipo</Th>
                  <Th>Etapa</Th>
                  <Th className="text-right">Valor</Th>
                  <Th>Situação</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((c) => (
                  <tr key={c.id}>
                    <Td>
                      <Link
                        href={`/contratos/alteracoes/${c.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {changeLabel(c)}
                      </Link>
                      <span className="block text-xs text-fg-muted">
                        {formatDay(c.requestedOn)}
                      </span>
                    </Td>
                    <Td>
                      <Link href={`/contratos/${c.contract.id}`} className="hover:underline">
                        {c.contract.number}
                      </Link>
                      <span className="block text-xs text-fg-muted">{c.contract.supplierName}</span>
                    </Td>
                    <Td>
                      {c.type.name}
                      <span className="block max-w-80 truncate text-xs text-fg-muted">
                        {c.description}
                      </span>
                    </Td>
                    <Td>
                      {c.currentStep ? WORKFLOW_STEPS[c.currentStep] : '—'}
                      {c.stepDueOn ? (
                        <span
                          className={`block text-xs ${c.overdue ? 'font-medium text-critical-fg' : 'text-fg-muted'}`}
                        >
                          {c.overdue ? 'Atrasada desde ' : 'Prazo '}
                          {formatDay(c.stepDueOn)}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {c.approvedAmount
                        ? money(c.approvedAmount)
                        : c.requestedAmount
                          ? money(c.requestedAmount)
                          : '—'}
                      {c.approvedAmount ? (
                        <span className="block text-xs text-fg-muted">aprovado</span>
                      ) : null}
                    </Td>
                    <Td>
                      <Badge tone={CHANGE_STATUS_TONE[c.status]}>{CHANGE_STATUSES[c.status]}</Badge>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {result.data.total > PAGE_SIZE ? (
            <div className="border-t border-line p-4">
              <Pagination
                page={page}
                pageCount={Math.ceil(result.data.total / PAGE_SIZE)}
                hrefFor={(n) =>
                  listHref('/contratos/alteracoes', params, {
                    pagina: n > 1 ? String(n) : undefined,
                  })
                }
              />
            </div>
          ) : null}
        </Card>
      )}
    </>
  );
}
