import {
  WORKFLOW_ASSIGNEE_TYPES,
  WORKFLOW_STAGE_TYPES,
  WORKFLOW_SUBJECTS,
  WORKFLOW_VERSION_STATUSES,
  type WorkflowDefinitionDetail,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { assigneeOptions } from '@/lib/assignees';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { newDraft, publishVersion, saveStages } from '../../actions';
import { StageEditor } from './stage-editor';

export const metadata = { title: 'Modelo de fluxo · NexContratos' };

const DONE: Record<string, string> = {
  criado: 'Modelo criado. Monte as etapas do rascunho.',
  rascunho: 'Rascunho criado a partir da versão publicada.',
  etapas: 'Etapas do rascunho gravadas.',
  publicado: 'Versão publicada. Os processos novos já usam esta versão.',
};

/** Modelo de fluxo e construtor das etapas (fase 10, tela 9). */
export default async function DefinitionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:workflow:read')) return <Denied />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <EmptyState title="Modelo não encontrado" />;
  const res = await load(() => api<WorkflowDefinitionDetail>(`/v1/workflow-definitions/${id}`));
  if (res.error) return <Problem error={res.error} />;
  const d = res.data;
  const design = can(me, 'contracts:workflow:design');
  const draft = d.versions.find((v) => v.status === 'rascunho');
  const published = d.versions.find((v) => v.status === 'publicada');
  const options = design && draft ? await assigneeOptions() : null;
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fluxos de trabalho', href: '/fluxos?aba=modelos' }, { label: d.name }]}
      />
      <PageHeader
        title={d.name}
        description={`${WORKFLOW_SUBJECTS[d.subject]} · ${d.description ?? 'sem descrição'}`}
        action={
          design && !draft ? (
            <ActionForm
              action={newDraft}
              hidden={{ id: d.id }}
              submitLabel="Editar em novo rascunho"
              variant="secondary"
            />
          ) : null
        }
      />
      <Flash message={ok ? (DONE[ok] ?? null) : null} />
      {draft && options ? (
        <Card className="mb-6">
          <CardHeader
            title={`Rascunho da versão ${draft.version}`}
            description="Processos em andamento continuam na versão em que começaram."
          />
          <StageEditor
            action={saveStages}
            definitionId={d.id}
            versionId={draft.id}
            stages={draft.stages}
            people={options.people}
            roles={options.roles}
            units={options.units}
          />
          {draft.stages.length ? (
            <div className="flex justify-end border-t border-line p-5">
              <ActionForm
                action={publishVersion}
                hidden={{ id: d.id, versionId: draft.id }}
                submitLabel={`Publicar a versão ${draft.version}`}
              />
            </div>
          ) : null}
        </Card>
      ) : null}
      {published ? (
        <Card className="mb-6">
          <CardHeader
            title={`Versão ${published.version} publicada`}
            description={
              published.publishedAt
                ? `Publicada em ${formatDateTime(published.publishedAt)}`
                : undefined
            }
          />
          <ol className="divide-y divide-line" data-testid="published-stages">
            {published.stages.map((s) => (
              <li key={s.id} className="p-4 text-sm">
                <p className="font-medium">
                  {s.position}. {s.name}{' '}
                  <span className="text-fg-muted">({WORKFLOW_STAGE_TYPES[s.stageType]})</span>
                </p>
                <p className="text-fg-muted">
                  {WORKFLOW_ASSIGNEE_TYPES[s.assigneeType]}
                  {s.assignee ? `: ${s.assignee.label}` : ''} · prazo de {s.dueDays} dia(s){' '}
                  {s.dueBusinessDays ? 'úteis' : 'corridos'}
                  {s.conditionType
                    ? ` · só quando ${s.conditionType.replace('_', ' ')} ${s.conditionValue}`
                    : ''}
                </p>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
      <Card>
        <CardHeader title="Versões" />
        <ul className="divide-y divide-line">
          {d.versions.map((v) => (
            <li key={v.id} className="flex items-center justify-between p-4 text-sm">
              <span>
                Versão {v.version} · {v.stages.length} etapa(s)
                {v.notes ? ` · ${v.notes}` : ''}
              </span>
              <Badge
                tone={
                  v.status === 'publicada' ? 'ok' : v.status === 'rascunho' ? 'info' : 'neutral'
                }
              >
                {WORKFLOW_VERSION_STATUSES[v.status]}
              </Badge>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
