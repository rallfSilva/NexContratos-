import { AI_DRAFT_KIND_LABELS, type AiDraftView } from '@nexmind/contracts';
import { Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { Breadcrumb, Input, Textarea } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { FormField } from '@/components/form-bits';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { exportDraft, saveDraft } from '../../actions';

export const metadata = { title: 'Minuta com IA · NexContratos' };

/** Revisão de uma minuta: texto editável, fontes conferidas, texto original da IA e exportação. */
export default async function DraftPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:ai:draft') || !me.modules.includes('contracts.ai')) return <Denied />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <EmptyState title="Minuta não encontrada" />;
  const res = await load(() => api<AiDraftView>(`/v1/ai/drafts/${id}`));
  if (res.error) return <Problem error={res.error} />;
  const d = res.data;
  const removed = (d.flags.removedCitations ?? 0) + (d.flags.removedLinks ?? 0);
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Minutas com IA', href: '/inteligencia/nexmind-ai/minutas' },
          { label: d.title },
        ]}
      />
      <PageHeader
        title={d.title}
        description={`${AI_DRAFT_KIND_LABELS[d.kind]} · versão ${d.version} · atualizada em ${formatDateTime(d.updatedAt)}`}
      />
      <Flash message={ok === 'salva' ? 'Revisão salva.' : null} />
      <div
        role="note"
        className="mb-4 rounded-lg border border-warn-line bg-warn-soft px-4 py-3 text-sm text-warn-fg"
      >
        {d.notice}
        {d.flags.gaps ? ` Faltam ${d.flags.gaps} trecho(s) para completar.` : ''}
        {removed
          ? ` O sistema tirou do texto ${removed} citação(ões) ou link(s) que não vieram dos registros.`
          : ''}
        {d.flags.noSources ? ' A IA não citou nenhum registro: confira o texto com atenção.' : ''}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Texto da minuta"
            description='As marcas [F1], [F2]... indicam o registro usado e saem do PDF. Títulos começam com "## " e itens com "- ".'
          />
          <ActionForm
            action={saveDraft}
            hidden={{ id: d.id, version: String(d.version) }}
            submitLabel="Salvar revisão"
            className="space-y-4 p-5"
          >
            <FormField label="Título" name="draft-title" required>
              <Input id="draft-title" name="title" defaultValue={d.title} maxLength={200} />
            </FormField>
            <FormField label="Texto" name="draft-body" required>
              <Textarea
                id="draft-body"
                name="body"
                defaultValue={d.body}
                rows={24}
                maxLength={100000}
                className="font-mono text-sm"
              />
            </FormField>
          </ActionForm>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Exportar"
              description="Gera o PDF da versão salva, com a marca MINUTA e o aviso de apoio de IA. Salve a revisão antes."
            />
            <ActionForm
              action={exportDraft}
              hidden={{ id: d.id }}
              submitLabel="Exportar PDF"
              variant="secondary"
              className="p-5"
            />
          </Card>
          <Card>
            <CardHeader title="Registros usados" description="Conferidos pelo sistema." />
            {d.sources.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhum registro citado.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {d.sources.map((s) => (
                  <li key={s.ref} className="px-5 py-2">
                    <span className="mr-2 font-mono text-xs text-fg-muted">{s.ref}</span>
                    {s.href ? (
                      <Link href={s.href} className="text-primary hover:underline">
                        {s.label}
                      </Link>
                    ) : (
                      s.label
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="space-y-1 p-5 text-sm">
            <p>
              Contratos:{' '}
              {d.contracts.map((c, i) => (
                <span key={c.id}>
                  {i ? ', ' : ''}
                  <Link href={`/contratos/${c.id}`} className="text-primary hover:underline">
                    {c.number}
                  </Link>
                </span>
              ))}
            </p>
            {d.periodStart || d.periodEnd ? (
              <p>
                Período: {formatDay(d.periodStart)} a{' '}
                {d.periodEnd ? formatDay(d.periodEnd) : 'hoje'}
              </p>
            ) : null}
            {d.guidance ? <p>Orientação: {d.guidance}</p> : null}
            <p className="text-fg-muted">
              Pedida por {d.createdBy ?? '—'} em {formatDateTime(d.createdAt)}
              {d.model ? ` · modelo ${d.model}` : ''}
            </p>
          </Card>
        </div>
      </div>
      {d.edited ? (
        <details className="mt-4 rounded-lg border border-line p-4 text-sm">
          <summary className="cursor-pointer font-medium">Texto original da IA</summary>
          <pre className="mt-3 whitespace-pre-wrap font-sans text-fg-muted">{d.generatedBody}</pre>
        </details>
      ) : null}
    </>
  );
}
