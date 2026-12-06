import {
  ATTENTION_CATEGORY_LABELS,
  ATTENTION_LEVEL_LABELS,
  ATTENTION_ORIGIN_LABELS,
  ATTENTION_RULE_LABELS,
  ATTENTION_STATUS_LABELS,
  type AttentionPage,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, EmptyState, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { LEVEL_TONE, STATUS_TONE } from './shared';

export const metadata = { title: 'Pontos de atenção · NexContratos' };

const STATUS_FILTERS = {
  abertos: 'Abertos e em tratamento',
  ...ATTENTION_STATUS_LABELS,
  todos: 'Todos',
} as const;

type Search = {
  situacao?: string;
  categoria?: string;
  nivel?: string;
  origem?: string;
  meus?: string;
  pagina?: string;
};

/**
 * Pontos de atenção (fase 12, entrega 5): o que as regras de alerta, as projeções e as sugestões
 * aceitas da IA apontam, para assumir e tratar com histórico.
 */
export default async function AttentionListPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:attention:read') || !me.modules.includes('contracts.risks')) {
    return <Denied />;
  }
  const status = sp.situacao && sp.situacao in STATUS_FILTERS ? sp.situacao : 'abertos';
  const page = Math.max(1, Number.parseInt(sp.pagina ?? '1', 10) || 1);
  const qs = new URLSearchParams({ status, page: String(page), sort: 'level' });
  if (sp.categoria && sp.categoria in ATTENTION_CATEGORY_LABELS) qs.set('category', sp.categoria);
  if (sp.nivel && sp.nivel in ATTENTION_LEVEL_LABELS) qs.set('level', sp.nivel);
  if (sp.origem && sp.origem in ATTENTION_ORIGIN_LABELS) qs.set('origin', sp.origem);
  if (sp.meus === '1') qs.set('mine', '1');
  const list = await load(() => api<AttentionPage>(`/v1/attention-points?${qs}`));
  const keep: Record<string, string | undefined> = { ...sp, pagina: undefined };
  const select = (
    name: keyof Search,
    label: string,
    options: Record<string, string>,
    all: string | null,
  ) => (
    <Field label={label} htmlFor={name}>
      <select
        id={name}
        name={name}
        defaultValue={sp[name] ?? (all ? '' : status)}
        className={inputClass}
      >
        {all ? <option value="">{all}</option> : null}
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <>
      <PageHeader
        title="Pontos de atenção"
        description="Gerados todo dia pelas regras de alerta e pelas projeções, ou aceitos a partir de sugestão da IA. Encerram sozinhos quando a condição deixa de existir."
        action={
          <Link href="/riscos/painel" className={buttonClass('secondary')}>
            Painel
          </Link>
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        {select('situacao', 'Situação', STATUS_FILTERS, null)}
        {select('categoria', 'Categoria', ATTENTION_CATEGORY_LABELS, 'Todas')}
        {select('nivel', 'Nível', ATTENTION_LEVEL_LABELS, 'Todos')}
        {select('origem', 'Origem', ATTENTION_ORIGIN_LABELS, 'Todas')}
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="meus" value="1" defaultChecked={sp.meus === '1'} />
          Comigo
        </label>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {list.error ? (
        <Problem error={list.error} />
      ) : (
        <Card>
          {list.data.items.length === 0 ? (
            <EmptyState
              title="Nenhum ponto de atenção"
              description="Nada com esses filtros no seu alcance."
            />
          ) : (
            <ul className="divide-y divide-line" data-testid="attention-points">
              {list.data.items.map((p) => (
                <li key={p.id} className="flex flex-wrap items-start justify-between gap-4 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-fg-muted">
                      {ATTENTION_CATEGORY_LABELS[p.category]} ·{' '}
                      {ATTENTION_RULE_LABELS[p.ruleCode] ?? ATTENTION_ORIGIN_LABELS[p.origin]}
                      {p.contract ? ` · contrato ${p.contract.number}` : ''}
                      {p.supplier ? ` · ${p.supplier.name}` : ''}
                    </p>
                    <Link
                      href={`/riscos/${p.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {p.title}
                    </Link>
                    <p className="text-xs text-fg-subtle">
                      Aberto em {formatDateTime(p.openedAt)}
                      {p.responsible ? ` · com ${p.responsible.name}` : ''}
                      {p.dueOn ? ` · prazo ${formatDay(p.dueOn)}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {p.origin !== 'regra' ? (
                      <Badge tone="info">{ATTENTION_ORIGIN_LABELS[p.origin]}</Badge>
                    ) : null}
                    <Badge tone={LEVEL_TONE[p.level] ?? 'neutral'}>
                      {ATTENTION_LEVEL_LABELS[p.level]}
                    </Badge>
                    <Badge tone={STATUS_TONE[p.status] ?? 'neutral'}>
                      {ATTENTION_STATUS_LABELS[p.status]}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-line p-4">
            <Pagination
              page={page}
              pageCount={Math.ceil(list.data.total / list.data.pageSize)}
              hrefFor={(n) => listHref('/riscos', keep, { pagina: String(n) })}
            />
          </div>
        </Card>
      )}
    </>
  );
}
