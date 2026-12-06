import {
  type Page,
  type SpecializedWorkflow,
  WORKFLOW_INSTANCE_STATUSES,
  WORKFLOW_SUBJECTS,
  type WorkflowDefinitionSummary,
  type WorkflowInstanceSummary,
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
import { Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { INSTANCE_TONE } from '@/lib/workflows-ui';
import { can, getMe } from '@/lib/me';
import { createDefinition } from './actions';

export const metadata = { title: 'Fluxos de trabalho · NexContratos' };

const PAGE = 25;
const TABS = { processos: 'Processos', modelos: 'Modelos', especializados: 'Fluxos dos módulos' };

/** Fluxos (fase 10, tela 8): processos e modelos em abas; os especializados ficam nos módulos. */
export default async function WorkflowsPage({
  searchParams,
}: {
  searchParams: Promise<{
    aba?: string;
    situacao?: string;
    modelo?: string;
    busca?: string;
    pagina?: string;
    ok?: string;
  }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:workflow:read')) return <Denied />;
  const tab = sp.aba && sp.aba in TABS ? sp.aba : 'processos';
  const page = Math.max(1, Number.parseInt(sp.pagina ?? '1', 10) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE) });
  if (sp.situacao && sp.situacao in WORKFLOW_INSTANCE_STATUSES) qs.set('status', sp.situacao);
  if (sp.modelo && /^[0-9a-f-]{36}$/i.test(sp.modelo)) qs.set('definitionId', sp.modelo);
  if (sp.busca?.trim()) qs.set('q', sp.busca.trim().slice(0, 200));
  const [definitions, instances, specialized] = await Promise.all([
    load(() => api<{ items: WorkflowDefinitionSummary[] }>('/v1/workflow-definitions')),
    tab === 'processos'
      ? load(() => api<Page<WorkflowInstanceSummary>>(`/v1/workflow-instances?${qs}`))
      : null,
    tab === 'especializados'
      ? load(() => api<{ items: SpecializedWorkflow[] }>('/v1/workflow-specialized'))
      : null,
  ]);
  const design = can(me, 'contracts:workflow:design');
  const keep = { aba: tab, situacao: sp.situacao, modelo: sp.modelo, busca: sp.busca };
  return (
    <>
      <PageHeader
        title="Fluxos de trabalho"
        description="Análise de documentos e processos administrativos avulsos, etapa por etapa, com prazo, responsável e histórico. Alterações contratuais, pedidos das atas e liquidações seguem nos próprios módulos."
        action={
          can(me, 'contracts:workflow:start') ? (
            <Link href="/fluxos/novo" className={buttonClass('primary')}>
              Iniciar processo
            </Link>
          ) : null
        }
      />
      <Flash message={sp.ok === 'criado' ? 'Modelo criado.' : null} />
      <nav aria-label="Abas dos fluxos" className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {Object.entries(TABS).map(([k, l]) => (
          <Link
            key={k}
            href={`/fluxos?aba=${k}`}
            aria-current={k === tab ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              k === tab
                ? 'border-primary font-semibold text-fg'
                : 'border-transparent text-fg-muted hover:text-fg'
            }`}
          >
            {l}
          </Link>
        ))}
      </nav>

      {tab === 'processos' && instances ? (
        <>
          <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
            <input type="hidden" name="aba" value="processos" />
            <Field label="Buscar" htmlFor="busca">
              <input id="busca" name="busca" defaultValue={sp.busca ?? ''} className={inputClass} />
            </Field>
            <Field label="Situação" htmlFor="situacao">
              <select
                id="situacao"
                name="situacao"
                defaultValue={sp.situacao ?? ''}
                className={inputClass}
              >
                <option value="">Todas</option>
                {Object.entries(WORKFLOW_INSTANCE_STATUSES).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Modelo" htmlFor="modelo">
              <select
                id="modelo"
                name="modelo"
                defaultValue={sp.modelo ?? ''}
                className={inputClass}
              >
                <option value="">Todos</option>
                {(definitions.data?.items ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Field>
            <button type="submit" className={buttonClass('secondary')}>
              Filtrar
            </button>
          </form>
          {instances.error ? (
            <Problem error={instances.error} />
          ) : (
            <Card>
              {instances.data.items.length === 0 ? (
                <EmptyState title="Nenhum processo" />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <Table data-testid="workflow-list">
                      <thead>
                        <tr>
                          <Th>Processo</Th>
                          <Th>Modelo</Th>
                          <Th>Etapa atual</Th>
                          <Th>Prazo</Th>
                          <Th>Situação</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {instances.data.items.map((i) => (
                          <tr key={i.id}>
                            <Td className="max-w-md">
                              <Link
                                href={`/fluxos/${i.id}`}
                                className="font-medium text-primary hover:underline"
                              >
                                {i.number} · {i.title}
                              </Link>
                              <p className="text-xs text-fg-muted">
                                {i.startedBy.name} · {formatDateTime(i.startedAt)}
                                {i.document ? ` · documento ${i.document.protocol}` : ''}
                              </p>
                            </Td>
                            <Td>
                              {i.definition.name}
                              <p className="text-xs text-fg-muted">versão {i.definition.version}</p>
                            </Td>
                            <Td>{i.currentStage?.name ?? '—'}</Td>
                            <Td>{formatDay(i.dueOn)}</Td>
                            <Td>
                              <Badge tone={INSTANCE_TONE[i.status]}>
                                {WORKFLOW_INSTANCE_STATUSES[i.status]}
                              </Badge>
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                  <div className="flex justify-end border-t border-line p-4">
                    <Pagination
                      page={page}
                      pageCount={Math.ceil(instances.data.total / PAGE)}
                      hrefFor={(n) => listHref('/fluxos', keep, { pagina: String(n) })}
                    />
                  </div>
                </>
              )}
            </Card>
          )}
        </>
      ) : null}

      {tab === 'modelos' ? (
        definitions.error ? (
          <Problem error={definitions.error} />
        ) : (
          <div className="space-y-6">
            <Card>
              {definitions.data.items.length === 0 ? (
                <EmptyState title="Nenhum modelo" />
              ) : (
                <ul className="divide-y divide-line" data-testid="workflow-models">
                  {definitions.data.items.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                      <div>
                        <Link
                          href={`/fluxos/modelos/${d.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {d.name}
                        </Link>
                        <p className="text-sm text-fg-muted">
                          {WORKFLOW_SUBJECTS[d.subject]} ·{' '}
                          {d.publishedVersion
                            ? `versão ${d.publishedVersion} publicada`
                            : 'sem versão publicada'}
                          {d.hasDraft ? ' · rascunho em edição' : ''} · {d.openInstances} em
                          andamento
                        </p>
                      </div>
                      <div className="flex gap-2">
                        {d.isSystem ? <Badge tone="neutral">Padrão</Badge> : null}
                        <Badge tone={d.active ? 'ok' : 'neutral'}>
                          {d.active ? 'Ativo' : 'Inativo'}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            {design ? (
              <Card>
                <CardHeader
                  title="Novo modelo"
                  description="Depois de criar, monte as etapas no rascunho e publique."
                />
                <ActionForm
                  action={createDefinition}
                  submitLabel="Criar modelo"
                  className="space-y-4 p-5"
                >
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Código" htmlFor="code">
                      <input id="code" name="code" className={inputClass} />
                    </Field>
                    <Field label="Nome" htmlFor="name">
                      <input id="name" name="name" className={inputClass} />
                    </Field>
                    <Field label="Assunto" htmlFor="subject">
                      <select id="subject" name="subject" className={inputClass}>
                        {Object.entries(WORKFLOW_SUBJECTS).map(([k, l]) => (
                          <option key={k} value={k}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <Field label="Descrição" htmlFor="description">
                    <textarea id="description" name="description" rows={2} className={inputClass} />
                  </Field>
                </ActionForm>
              </Card>
            ) : null}
          </div>
        )
      ) : null}

      {tab === 'especializados' && specialized ? (
        specialized.error ? (
          <Problem error={specialized.error} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {specialized.data.items.map((s) => (
              <Card key={s.code} className="p-5">
                <p className="text-xs text-fg-muted">{s.module}</p>
                <p className="font-semibold text-fg">{s.name}</p>
                <p className="mt-1 text-sm text-fg-muted">{s.description}</p>
                <div className="mt-3 flex gap-2">
                  <Link href={s.href} className={buttonClass('secondary')}>
                    Abrir
                  </Link>
                  {s.configHref ? (
                    <Link href={s.configHref} className={buttonClass('ghost')}>
                      Configurar
                    </Link>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        )
      ) : null}
    </>
  );
}
