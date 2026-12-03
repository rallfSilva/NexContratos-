import type {
  CommunicationSummary,
  CorrectiveActionSummary,
  InspectionSummary,
  OccurrenceSummary,
} from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { StatCard } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { addDaysIso, todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { InspectionList } from './inspection-list';

export const metadata = { title: 'Fiscalização · NexContratos' };

type List<T> = { items: T[]; total?: number };

/**
 * Central da fiscalização: o que pede atenção agora (inspeções minhas e atrasadas, ocorrências
 * abertas, providências e respostas vencidas). A API filtra pelos contratos que a pessoa vê.
 */
export default async function InspectionCenterPage() {
  const today = todayIso();
  const until = addDaysIso(today, 14);
  const [me, mine, overdue, running, occurrences, actions, communications] = await Promise.all([
    getMe(),
    load(() =>
      api<List<InspectionSummary>>(
        `/v1/inspections?mine=true&status=agendada&from=${today}&to=${until}&limit=50`,
      ),
    ),
    load(() => api<List<InspectionSummary>>('/v1/inspections?overdue=true&limit=50')),
    load(() => api<List<InspectionSummary>>('/v1/inspections?status=em_andamento&limit=50')),
    load(() => api<List<OccurrenceSummary>>('/v1/occurrences?open=true&limit=500')),
    load(() => api<List<CorrectiveActionSummary>>('/v1/corrective-actions?overdue=true&limit=500')),
    load(() => api<List<CommunicationSummary>>('/v1/communications?overdue=true&limit=500')),
  ]);
  if (mine.error) return <Problem error={mine.error} />;

  const count = (r: { data?: List<unknown> }) =>
    r.data ? (r.data.total ?? r.data.items.length) : '—';
  const critical = occurrences.data?.items.filter((o) => o.severity === 'critica').length ?? 0;

  return (
    <>
      <PageHeader
        title="Fiscalização"
        description="Acompanhe as inspeções, ocorrências, providências e comunicações dos contratos em que você atua."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/fiscalizacao/planos" className={buttonClass('ghost')}>
              Planos
            </Link>
            <Link href="/fiscalizacao/medicoes" className={buttonClass('ghost')}>
              Medições
            </Link>
            <Link href="/fiscalizacao/relatorios" className={buttonClass('ghost')}>
              Relatórios
            </Link>
            <Link href="/fiscalizacao/roteiros" className={buttonClass('ghost')}>
              Roteiros
            </Link>
            <Link
              href="/fiscalizacao/inspecoes?visao=calendario"
              className={buttonClass('secondary')}
            >
              Calendário
            </Link>
            {can(me, 'contracts:inspection:perform') ? (
              <Link href="/fiscalizacao/inspecoes/nova" className={buttonClass('primary')}>
                Agendar inspeção
              </Link>
            ) : null}
          </div>
        }
      />

      <section aria-label="Resumo" className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Minhas inspeções (14 dias)"
          value={count(mine)}
          icon="tasks"
          hint="Responsável ou participante"
          href="/fiscalizacao/inspecoes?minhas=1&situacao=agendada"
        />
        <StatCard
          label="Inspeções atrasadas"
          value={count(overdue)}
          icon="alert"
          hint="Agendadas com a data já passada"
          href="/fiscalizacao/inspecoes?atrasadas=1"
        />
        <StatCard
          label="Inspeções em andamento"
          value={count(running)}
          icon="inspect"
          hint="Iniciadas e ainda não concluídas"
          href="/fiscalizacao/inspecoes?situacao=em_andamento"
        />
        <StatCard
          label="Ocorrências abertas"
          value={count(occurrences)}
          icon="siren"
          hint={critical ? `${critical} crítica(s)` : 'Aguardando tratamento'}
          href="/fiscalizacao/ocorrencias?abertas=1"
        />
        <StatCard
          label="Providências vencidas"
          value={count(actions)}
          icon="activity"
          hint="Prazo passou sem conclusão"
          href="/fiscalizacao/providencias?vencidas=1"
        />
        <StatCard
          label="Respostas com prazo esgotado"
          value={count(communications)}
          icon="mail"
          hint="Comunicações à contratada sem resposta"
          href="/fiscalizacao/comunicacoes?vencidas=1"
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Minhas próximas inspeções" />
          <InspectionList
            items={mine.data.items}
            empty={{
              title: 'Nenhuma inspeção sua nos próximos 14 dias',
              description: 'As inspeções em que você é responsável ou participante aparecem aqui.',
            }}
          />
        </Card>
        <Card>
          <CardHeader title="Atrasadas" />
          {overdue.error ? (
            <Problem error={overdue.error} />
          ) : (
            <InspectionList
              items={overdue.data.items}
              empty={{ title: 'Nenhuma inspeção atrasada' }}
            />
          )}
        </Card>
      </div>
    </>
  );
}
