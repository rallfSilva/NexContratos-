import { Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { StatCard } from '@nexmind/ui/next';
import Link from 'next/link';
import { CountChart } from '@/components/count-chart';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { type GovernanceDashboard, rowsOf } from '@/lib/governance-ui';
import { load } from '@/lib/load';

export const metadata = { title: 'Painel de governança · NexContratos' };

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthLabel = (m: string) => {
  const [y, mm] = m.split('-');
  return `${MONTHS[Number(mm) - 1] ?? mm}/${y}`;
};

/** Painel de governança: documentos, tramitação e emissões, com o alcance de quem vê. */
export default async function GovernancePage() {
  const res = await load(() => api<GovernanceDashboard>('/v1/governance/dashboard'));
  return (
    <>
      <PageHeader
        title="Painel de governança"
        description="Documentos, tarefas, tempos de tramitação, processos parados e relatórios emitidos. Os números seguem o que o seu perfil pode ver."
      />
      {res.error ? <Problem error={res.error} /> : <Panel data={res.data} />}
    </>
  );
}

function Unavailable({ title, reason }: { title: string; reason: string }) {
  return (
    <Card>
      <CardHeader title={title} />
      <EmptyState title="Indisponível" description={reason} />
    </Card>
  );
}

function Panel({ data }: { data: GovernanceDashboard }) {
  const docs = data.documents;
  const wf = data.workflows;
  return (
    <section className="space-y-8" data-testid="governance-dashboard">
      {docs ? (
        'unavailable' in docs ? (
          <Unavailable title="Documentos" reason={docs.unavailable} />
        ) : (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold">Documentos</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Documentos visíveis"
                value={docs.total}
                icon="folder"
                href="/documentos/repositorio"
              />
            </div>
            <div className="grid gap-6 lg:grid-cols-2">
              <CountChart
                title="Por categoria"
                rows={rowsOf(docs.byCategory)}
                unit={['documento', 'documentos']}
              />
              <CountChart
                title="Por origem"
                rows={rowsOf(docs.bySource)}
                unit={['documento', 'documentos']}
              />
              <CountChart
                title="Situação da análise"
                rows={rowsOf(docs.byReview)}
                unit={['documento', 'documentos']}
              />
              <CountChart
                title="Validade"
                rows={rowsOf(docs.byValidity)}
                unit={['documento', 'documentos']}
              />
            </div>
          </div>
        )
      ) : null}

      {wf ? (
        'unavailable' in wf ? (
          <Unavailable title="Fluxos de trabalho" reason={wf.unavailable} />
        ) : (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold">Fluxos de trabalho</h2>
            <div className="grid gap-6 lg:grid-cols-2">
              <CountChart
                title="Tarefas por situação"
                rows={rowsOf(wf.tasksByStatus)}
                unit={['tarefa', 'tarefas']}
              />
              <CountChart
                title="Processos em andamento por etapa"
                rows={rowsOf(wf.instancesByStage)}
                unit={['processo', 'processos']}
              />
              <CountChart
                title="Tarefas pendentes por unidade"
                rows={rowsOf(wf.pendingByUnit)}
                unit={['tarefa', 'tarefas']}
              />
              <Card>
                <CardHeader
                  title="Tempo médio de tramitação"
                  description="Processos concluídos, por modelo."
                />
                {wf.averageDays.length === 0 ? (
                  <EmptyState title="Nenhum processo concluído" />
                ) : (
                  <ul className="divide-y divide-line text-sm">
                    {wf.averageDays.map((a) => (
                      <li key={a.flow} className="flex justify-between gap-3 p-4">
                        <span>{a.flow}</span>
                        <span className="text-fg-muted">
                          {a.days === null ? '–' : `${a.days.toLocaleString('pt-BR')} dia(s)`} ·{' '}
                          {a.finished} concluído(s)
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
            <Card>
              <CardHeader
                title="Processos parados"
                description="Sem movimentação há mais tempo que o limite."
              />
              {wf.stalled.length === 0 ? (
                <EmptyState title="Nenhum processo parado" />
              ) : (
                <ul className="divide-y divide-line text-sm" data-testid="stalled">
                  {wf.stalled.map((s) => (
                    <li key={s.id} className="flex flex-wrap justify-between gap-3 p-4">
                      <Link href={`/fluxos/${s.id}`} className="text-primary hover:underline">
                        {s.number} · {s.title}
                      </Link>
                      <span className="text-fg-muted">
                        {s.stage ?? 'sem etapa'} · {s.idleDays} dia(s) parado
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )
      ) : null}

      <div className="space-y-4">
        <h2 className="text-lg font-semibold">
          Relatórios emitidos {data.reports.scope === 'mine' ? '(seus)' : '(do órgão)'}
        </h2>
        <div className="grid gap-6 lg:grid-cols-2">
          <CountChart
            title="Por mês"
            rows={data.reports.byMonth.map((m) => ({ label: monthLabel(m.month), total: m.count }))}
            unit={['relatório', 'relatórios']}
          />
          <CountChart
            title="Por tipo"
            rows={rowsOf(data.reports.byKind)}
            unit={['relatório', 'relatórios']}
          />
        </div>
      </div>
    </section>
  );
}
