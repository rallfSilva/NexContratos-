import {
  DOCUMENT_ACCESS_LEVELS,
  DOCUMENT_FIELD_STATUSES,
  DOCUMENT_FIELD_TYPES,
  DOCUMENT_LIFECYCLE_STATUSES,
  DOCUMENT_LINK_TARGETS,
  DOCUMENT_ORIGIN_STATUSES,
  DOCUMENT_PROCESSING_METHODS,
  DOCUMENT_PROCESSING_STATUSES,
  DOCUMENT_PROCESSING_WARNINGS,
  DOCUMENT_REVIEW_STATUSES,
  DOCUMENT_SOURCES,
  DOCUMENT_VALIDITY,
  type DocumentDetail,
  type DocumentProcessing,
  type Page,
  WORKFLOW_EVENT_TYPES,
  WORKFLOW_INSTANCE_STATUSES,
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
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { AiAnalysisPanel } from '@/components/ai-analysis-panel';
import { AskAiButton } from '@/components/ask-ai-button';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';

import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import {
  DOC_PROCESS,
  DOC_READ,
  LIFECYCLE_TONE,
  REVIEW_TONE,
  VALIDITY_TONE,
  formatBytes,
} from '@/lib/documents-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import {
  archiveDocument,
  processDocument,
  restoreVersion,
  reviewField,
  startReview,
  unarchiveDocument,
} from './actions';

export const metadata = { title: 'Documento · NexContratos' };

const TABS = {
  dados: 'Dados',
  versoes: 'Versões',
  vinculos: 'Vínculos',
  analise: 'Análise',
  processamento: 'Processamento',
  historico: 'Histórico',
} as const;
type Tab = keyof typeof TABS;

const DONE: Record<string, string> = {
  arquivado: 'Documento arquivado.',
  reativado: 'Documento voltou a ativo.',
  processamento: 'Processamento pedido. O resultado aparece em instantes.',
  restaurado: 'Versão restaurada como nova versão.',
  campo: 'Campo revisado.',
};

/** Detalhe do documento (fase 10, tela 3), com abas. */
export default async function DocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aba?: string; ok?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const tab: Tab = sp.aba && sp.aba in TABS ? (sp.aba as Tab) : 'dados';
  const me = await getMe();
  if (!can(me, DOC_READ)) return <Denied />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <EmptyState title="Documento não encontrado" />;
  const doc = await load(() => api<DocumentDetail>(`/v1/documents/${id}`));
  if (doc.error) return <Problem error={doc.error} />;
  const d = doc.data;
  const workflowRead = can(me, 'contracts:workflow:read');
  const [processing, instances, definitions] = await Promise.all([
    tab === 'processamento'
      ? load(() => api<DocumentProcessing>(`/v1/documents/${id}/processing`))
      : null,
    (tab === 'analise' || tab === 'historico') && workflowRead
      ? load(() =>
          api<Page<WorkflowInstanceSummary>>(
            `/v1/workflow-instances?documentId=${d.id}&pageSize=50`,
          ),
        )
      : null,
    tab === 'analise' && can(me, 'contracts:workflow:start')
      ? load(() => api<{ items: WorkflowDefinitionSummary[] }>('/v1/workflow-definitions'))
      : null,
  ]);

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Gestão documental', href: '/documentos' },
          { label: 'Repositório', href: '/documentos/repositorio' },
          { label: d.protocol },
        ]}
      />
      <PageHeader
        title={d.title}
        description={`${d.protocol} · ${DOCUMENT_SOURCES[d.source]}${d.version > 1 ? ` · versão ${d.version}` : ''}`}
        action={
          <div className="flex flex-wrap gap-2">
            <AskAiButton me={me} contextType="documento" contextId={d.id} />
            {d.file ? (
              <a href={`/documentos/${d.id}/arquivo`} className={buttonClass('primary')}>
                Baixar arquivo
              </a>
            ) : null}
            {d.originHref ? (
              <Link href={d.originHref} className={buttonClass('secondary')}>
                Abrir no módulo de origem
              </Link>
            ) : null}
            {d.can.archive && d.lifecycleStatus === 'ativo' ? (
              <ReasonAction
                action={archiveDocument}
                fields={{ id: d.id }}
                label="Arquivar"
                title="Arquivar documento"
                description="O documento sai das listas de ativos, mas continua guardado e pesquisável. Nada é apagado."
                confirmLabel="Arquivar"
              />
            ) : null}
            {d.can.archive && d.lifecycleStatus === 'arquivado' ? (
              <ReasonAction
                action={unarchiveDocument}
                fields={{ id: d.id }}
                label="Reativar"
                title="Voltar o documento a ativo"
                description="Informe o motivo da reativação."
                confirmLabel="Reativar"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={sp.ok ? (DONE[sp.ok] ?? null) : null} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={LIFECYCLE_TONE[d.lifecycleStatus]}>
          {DOCUMENT_LIFECYCLE_STATUSES[d.lifecycleStatus]}
        </Badge>
        <Badge tone={REVIEW_TONE[d.reviewStatus]}>{DOCUMENT_REVIEW_STATUSES[d.reviewStatus]}</Badge>
        <Badge tone={VALIDITY_TONE[d.validity]}>{DOCUMENT_VALIDITY[d.validity]}</Badge>
        {d.accessLevel !== 'interno' ? (
          <Badge tone="warn">{DOCUMENT_ACCESS_LEVELS[d.accessLevel]}</Badge>
        ) : null}
        {!d.isCurrent ? (
          <Badge tone="neutral">{DOCUMENT_ORIGIN_STATUSES[d.originStatus]}</Badge>
        ) : null}
      </div>
      <nav
        aria-label="Abas do documento"
        className="mb-4 flex flex-wrap gap-1 border-b border-line"
      >
        {(Object.entries(TABS) as [Tab, string][]).map(([k, l]) => (
          <Link
            key={k}
            href={`/documentos/${d.id}?aba=${k}`}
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

      {tab === 'dados' ? <DataTab d={d} /> : null}
      {tab === 'versoes' ? <VersionsTab d={d} /> : null}
      {tab === 'vinculos' ? <LinksTab d={d} /> : null}
      {tab === 'analise' ? (
        <ReviewTab
          d={d}
          instances={instances}
          definitions={definitions?.data?.items.filter(
            (x) => x.subject === 'documento' && x.active && x.publishedVersion !== null,
          )}
          canRead={workflowRead}
        />
      ) : null}
      {tab === 'processamento' && processing ? (
        processing.error ? (
          <Problem error={processing.error} />
        ) : (
          <div className="space-y-4">
            <AiAnalysisPanel
              me={me}
              entityType="documento"
              entityId={d.id}
              canCompare={d.version > 1}
            />
            <ProcessingTab d={d} p={processing.data} canProcess={can(me, DOC_PROCESS)} />
          </div>
        )
      ) : null}
      {tab === 'historico' ? <HistoryTab d={d} instances={instances?.data?.items ?? []} /> : null}
    </>
  );
}

function DataTab({ d }: { d: DocumentDetail }) {
  const items: [string, ReactNode][] = [
    ['Tipo', d.kind],
    ['Categoria', d.category?.name ?? 'Sem categoria'],
    ['Número', d.documentNumber ?? '—'],
    ['Data do documento', formatDay(d.documentDate)],
    ['Validade', d.validUntil ? formatDay(d.validUntil) : 'Sem validade'],
    ['Competência', d.competence ?? '—'],
    ['Recebido em', formatDay(d.receivedOn)],
    ['Unidade', d.unit?.name ?? '—'],
    [
      'Contrato',
      d.contract ? <Link href={`/contratos/${d.contract.id}`}>{d.contract.number}</Link> : '—',
    ],
    ['Fornecedor', d.supplier?.name ?? '—'],
    ['Ata', d.priceRegistration?.number ?? '—'],
    ['Nível de acesso', DOCUMENT_ACCESS_LEVELS[d.accessLevel]],
    ['Fundamento do sigilo', d.accessBasis ?? '—'],
    ['Etiquetas', d.tags.length ? d.tags.join(', ') : '—'],
    ['Responsável pela análise', d.reviewer?.name ?? '—'],
    ['Incluído em', `${formatDateTime(d.createdAt)}${d.createdBy ? ` por ${d.createdBy}` : ''}`],
  ];
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Dados do documento" />
        <dl className="grid gap-4 p-5 sm:grid-cols-2">
          {items.map(([k, v]) => (
            <Item key={k} label={k}>
              {v}
            </Item>
          ))}
        </dl>
        {d.description ? <p className="border-t border-line p-5 text-sm">{d.description}</p> : null}
      </Card>
      <Card>
        <CardHeader title="Arquivo" />
        {d.file ? (
          <dl className="space-y-3 p-5 text-sm">
            <Item label="Nome">{d.file.name}</Item>
            <Item label="Tamanho">{formatBytes(d.file.sizeBytes)}</Item>
            <Item label="Tipo">{d.file.mimeType}</Item>
            <Item label="SHA-256">
              <span className="break-all font-mono text-xs">{d.file.sha256 ?? '—'}</span>
            </Item>
          </dl>
        ) : (
          <EmptyState title="Sem arquivo" />
        )}
        {d.lifecycleReason ? (
          <p className="border-t border-line p-5 text-sm text-fg-muted">
            Motivo da situação: {d.lifecycleReason}
          </p>
        ) : null}
      </Card>
    </div>
  );
}

function VersionsTab({ d }: { d: DocumentDetail }) {
  return (
    <Card>
      <CardHeader
        title="Versões"
        description="A versão nova substitui a anterior sem apagá-la. Restaurar cria uma versão nova com o arquivo antigo."
      />
      <div className="overflow-x-auto">
        <Table>
          <thead>
            <tr>
              <Th>Versão</Th>
              <Th>Título e número</Th>
              <Th>Data</Th>
              <Th>Validade</Th>
              <Th>Arquivo</Th>
              <Th>Situação</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {d.versions.map((v) => (
              <tr key={v.id}>
                <Td className="tabular-nums">{v.version}</Td>
                <Td>
                  {v.title}
                  {v.documentNumber ? (
                    <p className="text-xs text-fg-muted">nº {v.documentNumber}</p>
                  ) : null}
                </Td>
                <Td>{formatDay(v.documentDate)}</Td>
                <Td>{formatDay(v.validUntil)}</Td>
                <Td>
                  {v.file ? (
                    <a
                      href={`/documentos/${v.id}/arquivo`}
                      className="text-primary hover:underline"
                    >
                      {v.file.name}
                    </a>
                  ) : (
                    '—'
                  )}
                  {v.file?.sha256 ? (
                    <p className="font-mono text-xs text-fg-subtle">
                      {v.file.sha256.slice(0, 16)}…
                    </p>
                  ) : null}
                </Td>
                <Td>
                  <Badge tone={v.originStatus === 'current' ? 'ok' : 'neutral'}>
                    {DOCUMENT_ORIGIN_STATUSES[v.originStatus]}
                  </Badge>
                  <p className="text-xs text-fg-muted">
                    {formatDateTime(v.createdAt)}
                    {v.createdBy ? ` · ${v.createdBy}` : ''}
                  </p>
                </Td>
                <Td>
                  {d.can.restore && v.originStatus !== 'current' && v.file ? (
                    <ReasonAction
                      action={restoreVersion}
                      fields={{ id: v.id }}
                      label="Restaurar"
                      title={`Restaurar a versão ${v.version}`}
                      description="Cria uma versão nova com o arquivo e os dados desta versão. A atual continua guardada."
                      confirmLabel="Restaurar"
                    />
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}

function LinksTab({ d }: { d: DocumentDetail }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Vínculos"
          description="Registros de outros módulos ligados a este documento."
        />
        {d.links.length === 0 ? (
          <EmptyState title="Nenhum vínculo" />
        ) : (
          <ul className="divide-y divide-line">
            {d.links.map((l) => (
              <li key={l.id} className="p-4">
                <p className="text-xs text-fg-muted">{DOCUMENT_LINK_TARGETS[l.target]}</p>
                <Link href={l.href} className="font-medium text-primary hover:underline">
                  {l.label}
                </Link>
                {l.note ? <p className="text-sm text-fg-muted">{l.note}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {d.grants ? (
        <Card>
          <CardHeader
            title="Acessos concedidos"
            description="Quem pode ler este documento restrito ou sigiloso além do perfil padrão."
          />
          {d.grants.length === 0 ? (
            <EmptyState title="Nenhum acesso extra" />
          ) : (
            <ul className="divide-y divide-line">
              {d.grants.map((g) => (
                <li key={g.id} className="p-4">
                  <p className="font-medium">{g.label}</p>
                  <p className="text-sm text-fg-muted">
                    {g.reason ?? 'Sem motivo'} · {formatDateTime(g.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}
    </div>
  );
}

function ReviewTab({
  d,
  instances,
  definitions,
  canRead,
}: {
  d: DocumentDetail;
  instances: Awaited<ReturnType<typeof load<Page<WorkflowInstanceSummary>>>> | null;
  definitions: WorkflowDefinitionSummary[] | undefined;
  canRead: boolean;
}) {
  const open = instances?.data?.items.some((i) =>
    ['em_andamento', 'aguardando_complementacao', 'suspensa'].includes(i.status),
  );
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Análises do documento"
          description="A análise roda pelo fluxo genérico: cada etapa vira tarefa em Minhas tarefas."
        />
        {!canRead ? (
          <EmptyState title="Seu perfil não lê os fluxos" />
        ) : instances?.error ? (
          <Problem error={instances.error} />
        ) : (instances?.data?.items.length ?? 0) === 0 ? (
          <EmptyState title="Nenhuma análise iniciada" />
        ) : (
          <ul className="divide-y divide-line">
            {instances!.data!.items.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-3 p-4">
                <div>
                  <Link
                    href={`/fluxos/${i.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {i.number} · {i.title}
                  </Link>
                  <p className="text-sm text-fg-muted">
                    {i.definition.name} · iniciado em {formatDateTime(i.startedAt)}
                    {i.currentStage ? ` · etapa: ${i.currentStage.name}` : ''}
                  </p>
                </div>
                <Badge
                  tone={
                    i.status === 'em_andamento'
                      ? 'info'
                      : i.status === 'aprovada'
                        ? 'ok'
                        : 'neutral'
                  }
                >
                  {WORKFLOW_INSTANCE_STATUSES[i.status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {definitions ? (
        <Card>
          <CardHeader title="Enviar para análise" />
          {open ? (
            <p className="p-5 text-sm text-fg-muted">Já há uma análise em andamento.</p>
          ) : definitions.length === 0 ? (
            <EmptyState title="Nenhum fluxo de análise publicado" />
          ) : (
            <ActionForm
              action={startReview}
              hidden={{ id: d.id }}
              submitLabel="Iniciar análise"
              className="space-y-4 p-5"
            >
              <Field label="Fluxo" htmlFor="definitionId">
                <select id="definitionId" name="definitionId" className={inputClass}>
                  {definitions.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Título do processo" htmlFor="title">
                <input
                  id="title"
                  name="title"
                  defaultValue={`Análise: ${d.title}`.slice(0, 300)}
                  className={inputClass}
                />
              </Field>
              <Field label="Observações" htmlFor="notes">
                <textarea id="notes" name="notes" rows={3} className={inputClass} />
              </Field>
            </ActionForm>
          )}
        </Card>
      ) : null}
    </div>
  );
}

const FIELD_CONFIDENCE = { alta: 'alta', media: 'média', baixa: 'baixa' } as const;

function ProcessingTab({
  d,
  p,
  canProcess,
}: {
  d: DocumentDetail;
  p: DocumentProcessing;
  canProcess: boolean;
}) {
  const run = p.current;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Extração de texto e campos"
          description="Texto do arquivo (PDF, DOCX, XLSX) e, se ligado no ambiente, OCR das digitalizações. Os campos encontrados por regra precisam de conferência."
        />
        <div className="flex flex-wrap items-start justify-between gap-4 p-5">
          {run ? (
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <Item label="Situação">
                <Badge
                  tone={
                    run.status === 'falha'
                      ? 'critical'
                      : run.status.startsWith('concluido')
                        ? 'ok'
                        : 'info'
                  }
                >
                  {DOCUMENT_PROCESSING_STATUSES[run.status]}
                </Badge>
              </Item>
              <Item label="Método">
                {run.method ? DOCUMENT_PROCESSING_METHODS[run.method] : '—'}
              </Item>
              <Item label="Páginas e caracteres">
                {run.pages ?? '—'} · {run.chars ?? '—'}
              </Item>
              <Item label="Integridade">
                {run.integrityOk === null
                  ? '—'
                  : run.integrityOk
                    ? 'SHA-256 confere'
                    : 'SHA-256 diverge'}
              </Item>
              <Item label="Pedido em">{formatDateTime(run.createdAt)}</Item>
              <Item label="Concluído em">
                {run.finishedAt ? formatDateTime(run.finishedAt) : '—'}
              </Item>
            </dl>
          ) : (
            <p className="text-sm text-fg-muted">Este documento ainda não foi processado.</p>
          )}
          {canProcess && d.file ? (
            <ActionForm
              action={processDocument}
              hidden={{ id: d.id }}
              submitLabel="Processar agora"
              variant="secondary"
            />
          ) : null}
        </div>
        {run?.warnings.length ? (
          <ul className="list-disc border-t border-line p-5 pl-10 text-sm text-warn-fg">
            {run.warnings.map((w) => (
              <li key={w}>{DOCUMENT_PROCESSING_WARNINGS[w] ?? w}</li>
            ))}
          </ul>
        ) : null}
        {run?.error ? (
          <p className="border-t border-line p-5 text-sm text-critical">{run.error}</p>
        ) : null}
      </Card>
      <Card>
        <CardHeader title="Campos encontrados" />
        {p.fields.length === 0 ? (
          <EmptyState title="Nenhum campo encontrado" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Campo</Th>
                <Th>Valor</Th>
                <Th>Situação</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {p.fields.map((f) => (
                <tr key={f.id}>
                  <Td>
                    {f.label ?? DOCUMENT_FIELD_TYPES[f.fieldType]}
                    {f.method === 'ia' ? (
                      <p className="mt-1">
                        <Badge tone="info">
                          Sugestão da IA
                          {f.confidence ? ` · confiança ${FIELD_CONFIDENCE[f.confidence]}` : ''}
                        </Badge>
                      </p>
                    ) : null}
                  </Td>
                  <Td className="font-mono text-sm">
                    {f.correctedValue ?? f.value}
                    {f.occurrences > 1 ? (
                      <span className="text-xs text-fg-muted"> ({f.occurrences}×)</span>
                    ) : null}
                    {f.excerpt ? (
                      <p className="mt-1 max-w-md font-sans text-xs text-fg-muted">
                        “{f.excerpt}”{f.page ? ` (p. ${f.page})` : ''}
                      </p>
                    ) : null}
                  </Td>
                  <Td>
                    {DOCUMENT_FIELD_STATUSES[f.status]}
                    {f.reviewedBy ? (
                      <p className="text-xs text-fg-muted">{f.reviewedBy.name}</p>
                    ) : null}
                  </Td>
                  <Td>
                    {f.status === 'automatico' ? (
                      <div className="flex flex-wrap gap-2">
                        <ActionForm
                          action={reviewField}
                          hidden={{ id: d.id, fieldId: f.id, action: 'confirmar' }}
                          submitLabel="Confirmar"
                          variant="secondary"
                        />
                        <ActionForm
                          action={reviewField}
                          hidden={{ id: d.id, fieldId: f.id, action: 'descartar' }}
                          submitLabel="Descartar"
                          variant="ghost"
                        />
                      </div>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {p.textPreview ? (
        <Card>
          <CardHeader
            title="Início do texto extraído"
            description={`${p.textChars} caracteres no total. CPFs mascarados.`}
          />
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap p-5 text-xs">
            {p.textPreview}
          </pre>
        </Card>
      ) : null}
    </div>
  );
}

function HistoryTab({ d, instances }: { d: DocumentDetail; instances: WorkflowInstanceSummary[] }) {
  type Entry = { at: string; text: string };
  const entries: Entry[] = [
    ...d.versions.map((v) => ({
      at: v.createdAt,
      text: `Versão ${v.version} incluída${v.createdBy ? ` por ${v.createdBy}` : ''} (${DOCUMENT_ORIGIN_STATUSES[v.originStatus].toLowerCase()})`,
    })),
    ...d.links.map((l) => ({ at: l.createdAt, text: `Vínculo com ${l.label}` })),
    ...instances.flatMap((i) => [
      {
        at: i.startedAt,
        text: `${WORKFLOW_EVENT_TYPES.inicio} da análise ${i.number} por ${i.startedBy.name}`,
      },
      ...(i.finishedAt
        ? [
            {
              at: i.finishedAt,
              text: `Análise ${i.number}: ${WORKFLOW_INSTANCE_STATUSES[i.status].toLowerCase()}`,
            },
          ]
        : []),
    ]),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Card>
      <CardHeader
        title="Histórico"
        description="Versões, vínculos e análises. O registro completo de cada ação fica na auditoria."
      />
      <ol className="divide-y divide-line">
        {entries.map((e, i) => (
          <li key={`${e.at}-${i}`} className="flex gap-4 p-4 text-sm">
            <span className="w-40 shrink-0 tabular-nums text-fg-muted">{formatDateTime(e.at)}</span>
            <span>{e.text}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-medium break-words text-fg">{children ?? '—'}</dd>
    </div>
  );
}
