import {
  AI_ANALYSIS_KIND_LABELS,
  ATTENTION_CATEGORY_LABELS,
  ATTENTION_LEVEL_LABELS,
  AI_CLAUSE_THEME_LABELS,
  AI_SUMMARY_SECTION_LABELS,
  type AiAnalysisView,
  type AiCitedItem,
  type AiFact,
  type AiSource,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { acceptSuggestion } from '@/app/(app)/riscos/actions';
import { runAnalysis } from '../../actions';

export const metadata = { title: 'Análise · NexMind AI · NexContratos' };

const CHANGE_LABEL = { incluido: 'Incluído', removido: 'Removido', alterado: 'Alterado' } as const;
const CHANGE_TONE = { incluido: 'ok', removido: 'critical', alterado: 'warn' } as const;

function pages(s: AiSource) {
  if (!s.pageStart) return '';
  return s.pageEnd && s.pageEnd !== s.pageStart
    ? `, p. ${s.pageStart}-${s.pageEnd}`
    : `, p. ${s.pageStart}`;
}

/** Referências do item: trecho do documento vira link com a página. */
function Refs({ refs, sources }: { refs: string[]; sources: Map<string, AiSource> }) {
  return (
    <span className="ml-1 text-xs text-fg-muted">
      {refs.map((r) => {
        const s = sources.get(r);
        return s?.href ? (
          <Link
            key={r}
            href={s.href}
            className="mr-1 text-primary hover:underline"
            title={`${s.label}${pages(s)}`}
          >
            [{r}
            {s.pageStart ? ` p. ${s.pageStart}` : ''}]
          </Link>
        ) : (
          <span key={r} className="mr-1">
            [{r}]
          </span>
        );
      })}
    </span>
  );
}

function Items({ items, sources }: { items: AiCitedItem[]; sources: Map<string, AiSource> }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm">
      {items.map((i, n) => (
        <li key={n}>
          {i.text}
          <Refs refs={i.refs} sources={sources} />
        </li>
      ))}
    </ul>
  );
}

function Facts({ facts }: { facts: AiFact[] }) {
  if (!facts.length) return null;
  return (
    <Card>
      <CardHeader title="Dados do sistema" description="Lidos do cadastro, não da IA." />
      <dl className="grid gap-x-6 gap-y-3 p-5 text-sm sm:grid-cols-2">
        {facts.map((f) => (
          <div key={f.label}>
            <dt className="text-fg-muted">{f.label}</dt>
            <dd>{f.value ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export default async function AnalysisPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  if (!can(me, 'contracts:ai:analyze') || !me.modules.includes('contracts.ai')) return <Denied />;
  const res = await load(() => api<AiAnalysisView>(`/v1/ai/analyses/${id}`));
  if (res.error) return <Problem error={res.error} />;
  const a = res.data;
  const sources = new Map(a.sources.map((s) => [s.ref, s]));
  const canAccept = can(me, 'contracts:attention:manage') && me.modules.includes('contracts.risks');
  const out = a.output;
  const entityHref =
    a.entityType === 'contrato' ? `/contratos/${a.entityId}` : `/documentos/${a.entityId}`;
  const warnings = [
    a.notice,
    a.flags.removedItems
      ? `${a.flags.removedItems} item(ns) da resposta sem trecho que os sustente foram retirados.`
      : null,
    a.flags.removedCitations
      ? `${a.flags.removedCitations} referência(s) a trechos que a IA não recebeu foram retiradas.`
      : null,
  ].filter((w): w is string => !!w);
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'NexMind AI', href: '/inteligencia/nexmind-ai' },
          { label: a.entityLabel, href: entityHref },
          { label: AI_ANALYSIS_KIND_LABELS[a.kind] },
        ]}
      />
      <PageHeader
        title={`${AI_ANALYSIS_KIND_LABELS[a.kind]}: ${a.entityLabel}`}
        description={`Feita com apoio de IA por ${a.requestedBy} em ${formatDateTime(a.createdAt)}${a.model ? ` (${a.model})` : ''}. Confira nos trechos citados antes de usar.`}
        action={
          <ActionForm
            action={runAnalysis}
            hidden={{
              kind: a.kind,
              entityType: a.entityType,
              entityId: a.entityId,
              redo: '1',
              ...(out?.kind === 'comparacao' && out.before.id !== a.entityId
                ? { otherDocumentId: out.before.id }
                : {}),
            }}
            submitLabel="Refazer"
            variant="secondary"
          />
        }
      />
      <div className="space-y-4">
        {a.reused ? (
          <p className="text-sm text-fg-muted">
            Análise já registrada com o mesmo texto: nada foi enviado de novo à IA.
          </p>
        ) : null}
        {warnings.length ? (
          <Card>
            <ul className="list-disc space-y-1 p-5 pl-10 text-sm text-warn-fg">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Card>
        ) : null}
        {a.status === 'falha' ? (
          <Card>
            <p className="p-5 text-sm text-critical">
              {a.error ?? 'A análise falhou.'} Tente refazer em alguns minutos.
            </p>
          </Card>
        ) : null}

        {out?.kind === 'resumo' ? (
          <>
            <Facts facts={out.facts} />
            {out.sections.map((s) => (
              <Card key={s.section}>
                <CardHeader title={AI_SUMMARY_SECTION_LABELS[s.section]} />
                <div className="p-5">
                  <Items items={s.items} sources={sources} />
                </div>
              </Card>
            ))}
          </>
        ) : null}

        {out?.kind === 'clausulas' ? (
          <>
            {(Object.keys(AI_CLAUSE_THEME_LABELS) as (keyof typeof AI_CLAUSE_THEME_LABELS)[])
              .filter((t) => out.items.some((i) => i.theme === t))
              .map((t) => (
                <Card key={t}>
                  <CardHeader title={AI_CLAUSE_THEME_LABELS[t]} />
                  <ul className="divide-y divide-line text-sm">
                    {out.items
                      .filter((i) => i.theme === t)
                      .map((i, n) => (
                        <li key={n} className="space-y-1 px-5 py-3">
                          <p>
                            {i.text}
                            <Refs refs={i.refs} sources={sources} />
                          </p>
                          {i.review ? (
                            <p className="flex flex-wrap items-center gap-2">
                              <Badge tone="warn">Merece revisão</Badge>
                              <span className="text-fg-muted">{i.reviewReason}</span>
                            </p>
                          ) : null}
                        </li>
                      ))}
                  </ul>
                </Card>
              ))}
            {out.missingThemes.length ? (
              <Card>
                <CardHeader
                  title="Temas não encontrados no texto"
                  description="A IA não achou cláusula sobre estes temas. Confira no documento."
                />
                <p className="p-5 text-sm">
                  {out.missingThemes.map((t) => AI_CLAUSE_THEME_LABELS[t]).join(', ')}
                </p>
              </Card>
            ) : null}
          </>
        ) : null}

        {out?.kind === 'comparacao' ? (
          <>
            <Card>
              <CardHeader
                title="Resumo das mudanças"
                description={`Antes: ${out.before.title} (versão ${out.before.version}, ${out.before.protocol}). Depois: ${out.after.title} (versão ${out.after.version}, ${out.after.protocol}).`}
              />
              <div className="p-5">
                {out.summary.length ? (
                  <Items items={out.summary} sources={sources} />
                ) : (
                  <p className="text-sm text-fg-muted">Sem resumo da IA.</p>
                )}
              </div>
            </Card>
            <Facts facts={out.facts} />
            <Card>
              <CardHeader
                title="Diferenças achadas pelo sistema"
                description={`${out.totalBlocks} trecho(s) diferente(s)${out.totalBlocks > out.blocks.length ? `; exibidos os ${out.blocks.length} primeiros` : ''}. Comparação feita por algoritmo, sem IA.`}
              />
              <ul className="divide-y divide-line text-sm">
                {out.blocks.map((b) => (
                  <li key={b.ref} className="space-y-2 px-5 py-3">
                    <p className="flex items-center gap-2">
                      <span className="font-mono text-xs text-fg-muted">{b.ref}</span>
                      <Badge tone={CHANGE_TONE[b.change]}>{CHANGE_LABEL[b.change]}</Badge>
                    </p>
                    {b.before ? (
                      <p className="whitespace-pre-wrap rounded bg-critical-soft/40 p-2">
                        <span className="text-xs text-fg-muted">
                          Antes{b.pageBefore ? ` (p. ${b.pageBefore})` : ''}:{' '}
                        </span>
                        {b.before}
                      </p>
                    ) : null}
                    {b.after ? (
                      <p className="whitespace-pre-wrap rounded bg-ok-soft/40 p-2">
                        <span className="text-xs text-fg-muted">
                          Depois{b.pageAfter ? ` (p. ${b.pageAfter})` : ''}:{' '}
                        </span>
                        {b.after}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          </>
        ) : null}

        {out?.kind === 'extracao' ? (
          <Card>
            <CardHeader title="Campos sugeridos" />
            <div className="space-y-2 p-5 text-sm">
              <p>
                {out.suggested} campo(s) sugerido(s) em {out.document.title}
                {out.discarded
                  ? `; ${out.discarded} sugestão(ões) descartada(s) porque o trecho ou o valor não conferem com o texto`
                  : ''}
                .
              </p>
              <p>
                As sugestões aguardam confirmação na aba de processamento do documento.{' '}
                <Link
                  href={`/documentos/${out.document.id}?aba=processamento`}
                  className="text-primary hover:underline"
                >
                  Conferir os campos
                </Link>
              </p>
            </div>
          </Card>
        ) : null}

        {out?.kind === 'pontos_atencao' ? (
          <Card>
            <CardHeader
              title="Pontos de atenção sugeridos"
              description="Sugestões da IA. Só viram ponto de atenção se alguém com permissão aceitar."
            />
            {out.suggestions.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhuma sugestão com base nos trechos.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {out.suggestions.map((s, n) => {
                  const accepted = a.accepted.find((x) => x.index === n);
                  return (
                    <li key={n} className="space-y-2 px-5 py-4">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{s.title}</span>
                        <Badge tone="neutral">{ATTENTION_CATEGORY_LABELS[s.category]}</Badge>
                        <Badge tone="warn">{ATTENTION_LEVEL_LABELS[s.level]}</Badge>
                        <Badge tone="info">Confiança {s.confidence}</Badge>
                      </p>
                      <p>
                        {s.text}
                        <Refs refs={s.refs} sources={sources} />
                      </p>
                      {s.suggestion ? (
                        <p className="text-fg-muted">Providência sugerida: {s.suggestion}</p>
                      ) : null}
                      {accepted ? (
                        <Link
                          href={`/riscos/${accepted.pointId}`}
                          className="text-primary hover:underline"
                        >
                          Aceita: abrir o ponto de atenção
                        </Link>
                      ) : canAccept ? (
                        <ActionForm
                          action={acceptSuggestion}
                          hidden={{ analysisId: a.id, index: String(n) }}
                          submitLabel="Aceitar como ponto de atenção"
                          variant="secondary"
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        ) : null}

        {a.sources.length ? (
          <Card>
            <CardHeader title="Trechos citados" />
            <ul className="space-y-1 p-5 text-sm">
              {a.sources.map((s) => (
                <li key={s.ref}>
                  <span className="font-mono text-xs text-fg-muted">[{s.ref}]</span>{' '}
                  {s.href ? (
                    <Link href={s.href} className="text-primary hover:underline">
                      {s.label}
                    </Link>
                  ) : (
                    s.label
                  )}
                  {pages(s)}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </>
  );
}
