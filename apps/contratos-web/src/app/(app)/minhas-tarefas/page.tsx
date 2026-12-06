import {
  MY_TASK_ASSIGNMENTS,
  MY_TASK_GROUPS,
  MY_TASK_PRIORITIES,
  MY_TASK_SOURCES,
  type MyTaskGroup,
  type MyTaskList,
} from '@nexmind/contracts';
import {
  Badge,
  type BadgeTone,
  buttonClass,
  Card,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
} from '@nexmind/ui';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { getMe } from '@/lib/me';
import { claimTask } from './actions';

export const metadata = { title: 'Minhas tarefas · NexContratos' };

const PRIORITY_TONE: Record<string, BadgeTone> = {
  baixa: 'neutral',
  media: 'info',
  alta: 'warn',
  urgente: 'critical',
};

/**
 * Minhas tarefas (fase 10, tela 10): as pendências de todos os módulos, por grupo. Cada uma abre
 * a tela do próprio módulo para agir; as de perfil ou unidade podem ser assumidas.
 */
export default async function MyTasksPage({
  searchParams,
}: {
  searchParams: Promise<{ grupo?: string; origem?: string; busca?: string; ok?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  const group: MyTaskGroup =
    sp.grupo && sp.grupo in MY_TASK_GROUPS ? (sp.grupo as MyTaskGroup) : 'pendentes';
  const qs = new URLSearchParams({ group });
  if (sp.origem && sp.origem in MY_TASK_SOURCES) qs.set('source', sp.origem);
  if (sp.busca?.trim()) qs.set('q', sp.busca.trim().slice(0, 200));
  const list = await load(() => api<MyTaskList>(`/v1/my-tasks?${qs}`));
  const keep = { grupo: group, origem: sp.origem, busca: sp.busca };
  return (
    <>
      <PageHeader
        title="Minhas tarefas"
        description="Pendências de contratos, atas, financeiro, fiscalização e fluxos de trabalho que estão com você, com o seu perfil ou com a sua unidade."
      />
      <Flash
        message={
          sp.ok === 'claim' ? 'Tarefa assumida.' : sp.ok === 'release' ? 'Tarefa liberada.' : null
        }
      />
      {list.error ? (
        <Problem error={list.error} />
      ) : (
        <>
          <nav
            aria-label="Grupos de tarefas"
            className="mb-4 flex flex-wrap gap-1 border-b border-line"
          >
            {(Object.entries(MY_TASK_GROUPS) as [MyTaskGroup, string][]).map(([k, l]) => (
              <Link
                key={k}
                href={listHref('/minhas-tarefas', keep, { grupo: k })}
                aria-current={k === group ? 'page' : undefined}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${
                  k === group
                    ? 'border-primary font-semibold text-fg'
                    : 'border-transparent text-fg-muted hover:text-fg'
                }`}
              >
                {l}{' '}
                <span className="tabular-nums text-fg-subtle">({list.data.counts[k] ?? 0})</span>
              </Link>
            ))}
          </nav>
          <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
            <input type="hidden" name="grupo" value={group} />
            <Field label="Buscar" htmlFor="busca">
              <input id="busca" name="busca" defaultValue={sp.busca ?? ''} className={inputClass} />
            </Field>
            <Field label="Módulo" htmlFor="origem">
              <select
                id="origem"
                name="origem"
                defaultValue={sp.origem ?? ''}
                className={inputClass}
              >
                <option value="">Todos</option>
                {list.data.sources.map((s) => (
                  <option key={s} value={s}>
                    {MY_TASK_SOURCES[s]}
                  </option>
                ))}
              </select>
            </Field>
            <button type="submit" className={buttonClass('secondary')}>
              Filtrar
            </button>
          </form>
          <Card>
            {list.data.items.length === 0 ? (
              <EmptyState
                title="Nenhuma tarefa neste grupo"
                description={group === 'pendentes' ? 'Tudo em dia por aqui.' : undefined}
              />
            ) : (
              <ul className="divide-y divide-line" data-testid="my-tasks">
                {list.data.items.map((t) => {
                  const mine = !!t.claimedBy && t.claimedBy.name === me.user.name;
                  return (
                    <li
                      key={t.key}
                      className="flex flex-wrap items-start justify-between gap-4 p-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-fg-muted">
                          {MY_TASK_SOURCES[t.source]}
                          {t.contract ? ` · contrato ${t.contract.number}` : ''}
                        </p>
                        <Link href={t.href} className="font-medium text-primary hover:underline">
                          {t.title}
                        </Link>
                        <p className="text-sm text-fg-muted">
                          Etapa: {t.stage} · {MY_TASK_ASSIGNMENTS[t.assignment]} ({t.assigneeLabel})
                          {t.claimedBy ? ` · assumida por ${t.claimedBy.name}` : ''}
                        </p>
                        <p className="text-xs text-fg-subtle">
                          Entrou em {formatDateTime(t.receivedAt)}
                          {t.lastEvent?.text
                            ? ` · último registro: ${t.lastEvent.text}${t.lastEvent.by ? ` (${t.lastEvent.by})` : ''}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-2">
                        <div className="flex gap-2">
                          <Badge tone={PRIORITY_TONE[t.priority] ?? 'neutral'}>
                            {MY_TASK_PRIORITIES[t.priority]}
                          </Badge>
                          {t.dueOn ? (
                            <Badge tone={t.overdue ? 'critical' : 'neutral'}>
                              {t.overdue ? 'Venceu' : 'Prazo'} {formatDay(t.dueOn)}
                            </Badge>
                          ) : null}
                        </div>
                        {t.claimable && !t.claimedBy ? (
                          <ActionForm
                            action={claimTask}
                            hidden={{ source: t.source, id: t.id, op: 'claim', grupo: group }}
                            submitLabel="Assumir"
                            variant="secondary"
                          />
                        ) : null}
                        {mine ? (
                          <ActionForm
                            action={claimTask}
                            hidden={{ source: t.source, id: t.id, op: 'release', grupo: group }}
                            submitLabel="Liberar"
                            variant="ghost"
                          />
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <p className="mt-3 text-xs text-fg-subtle">
            Até {list.data.limitPerSource} itens por módulo; as concluídas cobrem os últimos 30
            dias.
          </p>
        </>
      )}
    </>
  );
}
