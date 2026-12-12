import {
  type FieldPanel,
  INSPECTION_STATUS,
  type MyTaskList,
  OCCURRENCE_SEVERITIES,
  OCCURRENCE_STATUS,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState } from '@nexmind/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });

function Block({
  id,
  title,
  count,
  empty,
  children,
}: {
  id: string;
  title: string;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  return (
    <Card data-testid={`campo-${id}`}>
      <CardHeader title={`${title} (${count})`} />
      {count === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <ul className="divide-y divide-line">{children}</ul>
      )}
    </Card>
  );
}

const row = 'flex flex-col gap-1 p-4 text-sm';

/**
 * Painel de campo (fase 13, entrega 7): o dia de quem fiscaliza, pensado para o celular
 * (uma coluna até o tablet, links grandes, sem tabela).
 */
export function FieldPanelView({ panel, tasks }: { panel: FieldPanel; tasks: MyTaskList | null }) {
  return (
    <section aria-labelledby="hoje-em-campo" className="mt-6 space-y-4" data-testid="painel-campo">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="hoje-em-campo" className="text-lg font-semibold text-heading">
          Hoje em campo · {formatDay(panel.today)}
        </h2>
        {tasks ? (
          <Link href="/minhas-tarefas" className="text-sm font-medium underline">
            Minhas tarefas: {tasks.counts.pendentes} pendentes
            {tasks.counts.vencidas ? `, ${tasks.counts.vencidas} vencidas` : ''}
          </Link>
        ) : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Block
          id="inspecoes"
          title="Inspeções de hoje"
          count={panel.inspectionsToday.length}
          empty="Nenhuma inspeção sua para hoje."
        >
          {panel.inspectionsToday.map((i) => (
            <li key={i.id} className={row}>
              <Link href={`/fiscalizacao/inspecoes/${i.id}`} className="font-medium underline">
                {time(i.scheduledStart)} · Inspeção {i.code}
              </Link>
              <span className="text-fg-muted">
                Contrato {i.contract.number} · {i.objective}
                {i.location ? ` · ${i.location}` : ''}
              </span>
              <span>
                <Badge tone={i.status === 'em_andamento' ? 'info' : 'neutral'}>
                  {INSPECTION_STATUS[i.status as keyof typeof INSPECTION_STATUS] ?? i.status}
                </Badge>
              </span>
            </li>
          ))}
        </Block>
        <Block
          id="prazos"
          title="Prazos próximos"
          count={panel.deadlines.length}
          empty="Nenhum prazo nos próximos 7 dias."
        >
          {panel.deadlines.map((d) => (
            <li key={`${d.kind}-${d.id}`} className={row}>
              <Link href={d.href} className="font-medium underline">
                {d.label}
              </Link>
              <span className="text-fg-muted">
                Contrato {d.contract.number} · {d.overdue ? 'venceu em' : 'vence em'}{' '}
                {formatDay(d.dueOn)}
              </span>
              {d.overdue ? (
                <span>
                  <Badge tone="critical">Vencido</Badge>
                </span>
              ) : null}
            </li>
          ))}
        </Block>
        <Block
          id="ocorrencias"
          title="Ocorrências abertas"
          count={panel.openOccurrences.length}
          empty="Nenhuma ocorrência aberta nos seus contratos."
        >
          {panel.openOccurrences.map((o) => (
            <li key={o.id} className={row}>
              <Link href={`/fiscalizacao/ocorrencias/${o.id}`} className="font-medium underline">
                Ocorrência {o.code} · contrato {o.contract.number}
              </Link>
              <span className="line-clamp-2 text-fg-muted">{o.summary}</span>
              <span className="flex flex-wrap gap-2">
                <Badge tone={['alta', 'critica'].includes(o.severity) ? 'critical' : 'neutral'}>
                  {OCCURRENCE_SEVERITIES[o.severity as keyof typeof OCCURRENCE_SEVERITIES] ??
                    o.severity}
                </Badge>
                <Badge tone="info">
                  {OCCURRENCE_STATUS[o.status as keyof typeof OCCURRENCE_STATUS] ?? o.status}
                </Badge>
              </span>
            </li>
          ))}
        </Block>
        <Block
          id="manifestacoes"
          title="Manifestações recebidas"
          count={panel.manifestations.length}
          empty="Nenhuma resposta ou manifestação nos últimos 15 dias."
        >
          {panel.manifestations.map((m) => (
            <li key={m.id} className={row}>
              <Link href={`/fiscalizacao/comunicacoes/${m.id}`} className="font-medium underline">
                {m.origin === 'contratada' ? 'Manifestação' : 'Resposta'} {m.code} · {m.subject}
              </Link>
              <span className="text-fg-muted">
                Contrato {m.contract.number} · {formatDateTime(m.receivedAt)}
              </span>
            </li>
          ))}
        </Block>
      </div>
    </section>
  );
}
