import {
  ATTENTION_CATEGORY_LABELS,
  ATTENTION_EVENT_LABELS,
  ATTENTION_LEVEL_LABELS,
  ATTENTION_ORIGIN_LABELS,
  ATTENTION_RULE_LABELS,
  ATTENTION_STATUS_LABELS,
  type AttentionPointDetail,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { attentionAction } from '../actions';
import { LEVEL_TONE, STATUS_TONE } from '../shared';

export const metadata = { title: 'Ponto de atenção · NexContratos' };

const DONE: Record<string, string> = {
  assumir: 'Ponto assumido.',
  prazo: 'Prazo registrado.',
  comentar: 'Comentário registrado.',
  resolver: 'Ponto resolvido.',
  descartar: 'Ponto descartado.',
  aceito: 'Sugestão aceita: agora é um ponto de atenção.',
};

const label = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Valor das evidências em texto (listas de contratos viram linhas). */
function Value({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <>—</>;
  if (Array.isArray(v)) {
    return (
      <ul className="list-disc pl-5">
        {v.map((x, i) => (
          <li key={i}>
            {typeof x === 'object' && x
              ? Object.entries(x as Record<string, unknown>)
                  .filter(([k]) => k !== 'id')
                  .map(([, y]) => String(y))
                  .join(' · ')
              : String(x)}
          </li>
        ))}
      </ul>
    );
  }
  if (typeof v === 'object') {
    return (
      <>
        {Object.entries(v as Record<string, unknown>)
          .map(([k, y]) => `${k}: ${String(y)}`)
          .join(' · ')}
      </>
    );
  }
  if (typeof v === 'number') return <>{v.toLocaleString('pt-BR')}</>;
  return <>{String(v)}</>;
}

export default async function AttentionPointPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:attention:read') || !me.modules.includes('contracts.risks')) {
    return <Denied />;
  }
  const res = await load(() => api<AttentionPointDetail>(`/v1/attention-points/${id}`));
  if (res.error) return <Problem error={res.error} />;
  const p = res.data;
  const open = p.status === 'aberto' || p.status === 'em_tratamento';
  const manage = p.can.manage;
  return (
    <>
      <Breadcrumb items={[{ label: 'Pontos de atenção', href: '/riscos' }, { label: p.title }]} />
      <PageHeader
        title={p.title}
        description={`${ATTENTION_CATEGORY_LABELS[p.category]} · ${ATTENTION_RULE_LABELS[p.ruleCode] ?? ATTENTION_ORIGIN_LABELS[p.origin]} · aberto em ${formatDateTime(p.openedAt)}`}
      />
      <Flash message={sp.ok ? (DONE[sp.ok] ?? null) : null} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={LEVEL_TONE[p.level] ?? 'neutral'}>
          Nível {ATTENTION_LEVEL_LABELS[p.level].toLowerCase()}
        </Badge>
        <Badge tone={STATUS_TONE[p.status] ?? 'neutral'}>{ATTENTION_STATUS_LABELS[p.status]}</Badge>
        {p.origin !== 'regra' ? (
          <Badge tone="info">{ATTENTION_ORIGIN_LABELS[p.origin]}</Badge>
        ) : null}
        {p.confidence ? <Badge tone="neutral">Confiança {p.confidence}</Badge> : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Por que este ponto existe" description={p.criterion} />
            <dl className="grid gap-x-6 gap-y-3 p-5 text-sm sm:grid-cols-2">
              {Object.entries(p.evidence).map(([k, v]) => (
                <div key={k} className={Array.isArray(v) ? 'sm:col-span-2' : undefined}>
                  <dt className="text-fg-muted">{label(k)}</dt>
                  <dd>
                    <Value v={v} />
                  </dd>
                </div>
              ))}
            </dl>
            {p.suggestion ? (
              <p className="border-t border-line p-5 text-sm">
                <span className="font-medium">Providência sugerida: </span>
                {p.suggestion}
              </p>
            ) : null}
            {p.sources.length ? (
              <ul className="space-y-1 border-t border-line p-5 text-sm">
                {p.sources.map((s) => (
                  <li key={s.ref}>
                    <span className="font-mono text-xs text-fg-muted">[{s.ref}]</span>{' '}
                    {s.href ? (
                      <Link href={s.href} className="text-primary hover:underline">
                        {s.label}
                      </Link>
                    ) : (
                      s.label
                    )}
                    {s.pageStart ? `, p. ${s.pageStart}` : ''}
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
          <Card>
            <CardHeader title="Histórico" />
            <ol className="divide-y divide-line text-sm">
              {p.events.map((e) => (
                <li key={e.id} className="px-5 py-3">
                  <p>
                    <span className="font-medium">{ATTENTION_EVENT_LABELS[e.kind]}</span>
                    <span className="text-fg-muted">
                      {' '}
                      · {e.by ?? 'rotina diária'} · {formatDateTime(e.createdAt)}
                    </span>
                  </p>
                  {e.note ? <p className="text-fg-muted">{e.note}</p> : null}
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <dl className="space-y-3 p-5 text-sm">
              <div>
                <dt className="text-fg-muted">Assunto</dt>
                <dd>
                  {p.href ? (
                    <Link href={p.href} className="text-primary hover:underline">
                      {p.contract ? `Contrato ${p.contract.number}` : (p.supplier?.name ?? 'Abrir')}
                    </Link>
                  ) : (
                    'Carteira de contratos'
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-fg-muted">Responsável</dt>
                <dd>{p.responsible?.name ?? 'Ninguém assumiu'}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Prazo</dt>
                <dd>{p.dueOn ? formatDay(p.dueOn) : '—'}</dd>
              </div>
              {p.closedAt ? (
                <div>
                  <dt className="text-fg-muted">Encerrado em</dt>
                  <dd>{formatDateTime(p.closedAt)}</dd>
                </div>
              ) : null}
            </dl>
          </Card>
          {manage && open ? (
            <Card>
              <CardHeader title="Tratar" />
              <div className="space-y-5 p-5">
                <ActionForm
                  action={attentionAction}
                  hidden={{ id: p.id, action: 'assumir' }}
                  submitLabel="Assumir"
                  variant="secondary"
                />
                <ActionForm
                  action={attentionAction}
                  hidden={{ id: p.id, action: 'prazo' }}
                  submitLabel="Definir prazo"
                  variant="secondary"
                >
                  <Field label="Prazo" htmlFor="dueOn">
                    <input id="dueOn" name="dueOn" type="date" className={inputClass} />
                  </Field>
                </ActionForm>
                <ActionForm
                  action={attentionAction}
                  hidden={{ id: p.id, action: 'comentar' }}
                  submitLabel="Comentar"
                  variant="secondary"
                >
                  <Field label="Comentário" htmlFor="note-comentar">
                    <textarea id="note-comentar" name="note" rows={2} className={inputClass} />
                  </Field>
                </ActionForm>
                <ActionForm
                  action={attentionAction}
                  hidden={{ id: p.id, action: 'resolver' }}
                  submitLabel="Resolver"
                >
                  <Field label="O que foi feito" htmlFor="note-resolver">
                    <textarea id="note-resolver" name="note" rows={3} className={inputClass} />
                  </Field>
                </ActionForm>
                <ActionForm
                  action={attentionAction}
                  hidden={{ id: p.id, action: 'descartar' }}
                  submitLabel="Descartar"
                  variant="ghost"
                >
                  <Field label="Justificativa do descarte" htmlFor="note-descartar">
                    <textarea id="note-descartar" name="note" rows={3} className={inputClass} />
                  </Field>
                </ActionForm>
              </div>
            </Card>
          ) : manage ? (
            <Card>
              <div className="p-5">
                <ActionForm
                  action={attentionAction}
                  hidden={{ id: p.id, action: 'comentar' }}
                  submitLabel="Comentar"
                  variant="secondary"
                >
                  <Field label="Comentário" htmlFor="note-comentar">
                    <textarea id="note-comentar" name="note" rows={2} className={inputClass} />
                  </Field>
                </ActionForm>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
