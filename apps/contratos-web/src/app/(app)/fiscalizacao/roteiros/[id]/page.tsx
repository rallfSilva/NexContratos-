import {
  CHECKLIST_RESPONSE_TYPES,
  CHECKLIST_VERSION_STATUS,
  OBJECT_TYPES,
  type ChecklistTemplateDetail,
  type ChecklistVersion,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { duplicateTemplate, saveItems, templateStep, updateTemplate } from '../actions';
import { DuplicateDialog, EditTemplateDialog } from '../template-dialogs';
import { ItemsEditor } from './items-editor';

export const metadata = { title: 'Roteiro de inspeção · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Roteiro criado. Inclua as perguntas e publique.',
  salvo: 'Dados salvos.',
  duplicado: 'Roteiro duplicado. Ajuste as perguntas e publique.',
  'nova-versao': 'Nova versão em rascunho, com as perguntas da publicada.',
  perguntas: 'Perguntas salvas no rascunho.',
  publicado: 'Versão publicada. Ela passa a ser oferecida nas novas inspeções.',
};

export default async function TemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<ChecklistTemplateDetail>(`/v1/checklist-templates/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const t = result.data;
  const manage = can(me, 'contracts:inspection:checklist_manage');
  const versionFor = (vid: string) =>
    load(() => api<ChecklistVersion>(`/v1/checklist-template-versions/${encodeURIComponent(vid)}`));
  const [draft, published] = await Promise.all([
    t.draftVersion ? versionFor(t.draftVersion.id) : null,
    t.publishedVersion ? versionFor(t.publishedVersion.id) : null,
  ]);

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Roteiros', href: '/fiscalizacao/roteiros' },
          { label: t.name },
        ]}
      />
      <PageHeader
        title={t.name}
        description={
          t.description ?? (t.objectTypes.map((o) => OBJECT_TYPES[o]).join(' · ') || undefined)
        }
        action={
          manage ? (
            <div className="flex flex-wrap gap-2">
              {draft?.data ? (
                <ReasonAction
                  action={templateStep}
                  fields={{ id: t.id, op: 'publish', versionId: draft.data.id }}
                  label="Publicar rascunho"
                  variant="primary"
                  title={`Publicar a versão ${draft.data.versionNumber}`}
                  description={`${draft.data.items.length} pergunta(s). As novas inspeções passam a usar esta versão; as já agendadas mantêm a que escolheram.`}
                  confirmLabel="Publicar"
                  needsReason={false}
                />
              ) : (
                <ReasonAction
                  action={templateStep}
                  fields={{ id: t.id, op: 'version' }}
                  label="Nova versão"
                  title="Nova versão do roteiro"
                  description="Cria um rascunho com as perguntas da versão publicada. Descreva o que vai mudar."
                  confirmLabel="Criar rascunho"
                />
              )}
              {t.publishedVersion ? <DuplicateDialog action={duplicateTemplate} t={t} /> : null}
              <EditTemplateDialog action={updateTemplate} t={t} />
            </div>
          ) : null
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />
      <div className="mb-6 flex flex-wrap gap-2">
        {t.isSystem ? <Badge tone="neutral">Modelo padrão</Badge> : null}
        {!t.active ? <Badge tone="neutral">Inativo</Badge> : <Badge tone="ok">Ativo</Badge>}
      </div>

      {draft?.data && manage ? (
        <Card className="mb-6">
          <CardHeader
            title={`Rascunho: versão ${draft.data.versionNumber}`}
            description="Edite à vontade; nada muda nas inspeções até publicar."
          />
          <ItemsEditor
            action={saveItems}
            templateId={t.id}
            versionId={draft.data.id}
            items={draft.data.items}
          />
        </Card>
      ) : null}

      {published?.data ? (
        <Card className="mb-6">
          <CardHeader
            title={`Versão publicada: ${published.data.versionNumber}`}
            description={
              published.data.publishedAt
                ? `Publicada em ${formatDateTime(published.data.publishedAt)}`
                : undefined
            }
          />
          <ol className="divide-y divide-line">
            {published.data.items.map((q) => (
              <li key={q.id} className="px-5 py-3 text-sm">
                {q.section ? (
                  <p className="text-xs font-semibold text-fg-muted">{q.section}</p>
                ) : null}
                <p className="font-medium text-fg">
                  {q.position}. {q.question}
                  {q.required ? <span className="text-critical-fg"> *</span> : null}
                </p>
                <p className="text-xs text-fg-muted">
                  {CHECKLIST_RESPONSE_TYPES[q.responseType]}
                  {q.numberUnit ? ` (${q.numberUnit})` : ''}
                  {q.evidenceOnNonConformity ? ' · evidência se não conforme' : ''}
                  {q.criterion ? ` · ${q.criterion}` : ''}
                </p>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Versões" />
        <ol className="divide-y divide-line">
          {t.versions.map((v) => (
            <li key={v.id} className="flex items-center justify-between px-5 py-3 text-sm">
              <span>
                Versão {v.versionNumber}
                {v.publishedAt ? ` · ${formatDateTime(v.publishedAt)}` : ''}
              </span>
              <Badge tone={v.status === 'publicada' ? 'ok' : 'info'}>
                {CHECKLIST_VERSION_STATUS[v.status]}
              </Badge>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}
