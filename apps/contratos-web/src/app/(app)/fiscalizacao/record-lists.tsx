import {
  ACTION_PRIORITIES,
  ACTION_STATUS,
  COMMUNICATION_KINDS,
  COMMUNICATION_STATUS,
  OCCURRENCE_CATEGORIES,
  OCCURRENCE_SEVERITIES,
  OCCURRENCE_STATUS,
  OCCURRENCE_TYPES,
  type CommunicationSummary,
  type CorrectiveActionSummary,
  type OccurrenceSummary,
} from '@nexmind/contracts';
import { Badge, EmptyState } from '@nexmind/ui';
import Link from 'next/link';
import { formatDate } from '@/lib/format';
import {
  ACTION_STATUS_TONE,
  COMMUNICATION_STATUS_TONE,
  OCCURRENCE_STATUS_TONE,
  SEVERITY_TONE,
} from '@/lib/inspection-ui';

const row = 'flex flex-wrap items-start justify-between gap-3 p-4 hover:bg-hover/40';

export function OccurrenceList({ items, empty }: { items: OccurrenceSummary[]; empty: string }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((o) => (
        <li key={o.id}>
          <Link href={`/fiscalizacao/ocorrencias/${o.id}`} className={row}>
            <div className="min-w-0 flex-1">
              <p className="font-medium text-primary">
                {OCCURRENCE_TYPES[o.type]} {o.number}/{o.year} · {OCCURRENCE_CATEGORIES[o.category]}
              </p>
              <p className="mt-0.5 line-clamp-2 text-sm text-fg">{o.description}</p>
              <p className="mt-1 text-xs text-fg-muted">
                Contrato {o.contract.number} · identificada em {formatDate(o.identifiedOn)}
                {o.handler ? ` · ${o.handler.name}` : ''}
                {o.dueOn ? ` · prazo ${formatDate(o.dueOn)}` : ''}
              </p>
            </div>
            <span className="flex flex-wrap justify-end gap-1">
              <Badge tone={SEVERITY_TONE[o.severity] ?? 'neutral'}>
                {OCCURRENCE_SEVERITIES[o.severity]}
              </Badge>
              {o.overdue ? <Badge tone="critical">Prazo vencido</Badge> : null}
              <Badge tone={OCCURRENCE_STATUS_TONE[o.status] ?? 'neutral'}>
                {OCCURRENCE_STATUS[o.status]}
              </Badge>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function ActionList({ items, empty }: { items: CorrectiveActionSummary[]; empty: string }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((a) => (
        <li key={a.id}>
          <Link href={`/fiscalizacao/providencias/${a.id}`} className={row}>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 font-medium text-primary">{a.description}</p>
              <p className="mt-1 text-xs text-fg-muted">
                Contrato {a.contract.number}
                {a.occurrence
                  ? ` · ocorrência ${a.occurrence.number}/${a.occurrence.year}`
                  : ''} · {a.responsible.name} · prazo {formatDate(a.dueOn)}
              </p>
            </div>
            <span className="flex flex-wrap justify-end gap-1">
              <Badge
                tone={
                  a.priority === 'urgente' ? 'critical' : a.priority === 'alta' ? 'warn' : 'neutral'
                }
              >
                {ACTION_PRIORITIES[a.priority]}
              </Badge>
              {a.overdue ? <Badge tone="critical">Vencida</Badge> : null}
              <Badge tone={ACTION_STATUS_TONE[a.status] ?? 'neutral'}>
                {ACTION_STATUS[a.status]}
              </Badge>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function CommunicationList({
  items,
  empty,
}: {
  items: CommunicationSummary[];
  empty: string;
}) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((c) => (
        <li key={c.id}>
          <Link href={`/fiscalizacao/comunicacoes/${c.id}`} className={row}>
            <div className="min-w-0 flex-1">
              <p className="font-medium text-primary">
                {c.number}/{c.year} · {c.subject}
              </p>
              <p className="mt-1 text-xs text-fg-muted">
                {c.origin === 'contratada'
                  ? 'Manifestação da contratada pelo portal'
                  : `${COMMUNICATION_KINDS[c.kind]} · para ${c.recipientName}`}{' '}
                · contrato {c.contract.number}
                {c.responseDueOn ? ` · resposta até ${formatDate(c.responseDueOn)}` : ''}
              </p>
            </div>
            <span className="flex flex-wrap justify-end gap-1">
              {c.overdue && c.status !== 'prazo_esgotado' ? (
                <Badge tone="critical">Prazo vencido</Badge>
              ) : null}
              <Badge tone={COMMUNICATION_STATUS_TONE[c.status] ?? 'neutral'}>
                {COMMUNICATION_STATUS[c.status]}
              </Badge>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
