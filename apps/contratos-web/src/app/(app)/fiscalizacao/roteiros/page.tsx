import { OBJECT_TYPES, type ChecklistTemplateSummary } from '@nexmind/contracts';
import { Badge, Card, EmptyState, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createTemplate } from './actions';
import { NewTemplateDialog } from './template-dialogs';

export const metadata = { title: 'Roteiros de inspeção · NexContratos' };

export default async function TemplatesPage() {
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: ChecklistTemplateSummary[] }>('/v1/checklist-templates')),
  ]);
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fiscalização', href: '/fiscalizacao' }, { label: 'Roteiros' }]}
      />
      <PageHeader
        title="Roteiros de inspeção"
        description="Perguntas (checklists) usadas nas inspeções. Cada publicação gera uma versão; inspeções já feitas guardam a versão que usaram."
        action={
          can(me, 'contracts:inspection:checklist_manage') ? (
            <NewTemplateDialog action={createTemplate} />
          ) : null
        }
      />
      {result.error ? (
        <Problem error={result.error} />
      ) : result.data.items.length === 0 ? (
        <Card>
          <EmptyState title="Nenhum roteiro" />
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {result.data.items.map((t) => (
            <li key={t.id}>
              <Link href={`/fiscalizacao/roteiros/${t.id}`} className="block h-full">
                <Card className="h-full p-5 transition-colors hover:border-primary">
                  <p className="font-semibold text-heading">{t.name}</p>
                  {t.description ? (
                    <p className="mt-1 line-clamp-2 text-sm text-fg-muted">{t.description}</p>
                  ) : null}
                  <p className="mt-2 text-xs text-fg-muted">
                    {t.objectTypes.map((o) => OBJECT_TYPES[o]).join(' · ') || 'Qualquer objeto'}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {t.publishedVersion ? (
                      <Badge tone="ok">
                        Versão {t.publishedVersion.versionNumber} · {t.publishedVersion.items}{' '}
                        perguntas
                      </Badge>
                    ) : (
                      <Badge tone="warn">Sem versão publicada</Badge>
                    )}
                    {t.draftVersion ? (
                      <Badge tone="info">Rascunho v{t.draftVersion.versionNumber}</Badge>
                    ) : null}
                    {t.isSystem ? <Badge tone="neutral">Modelo padrão</Badge> : null}
                    {!t.active ? <Badge tone="neutral">Inativo</Badge> : null}
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
