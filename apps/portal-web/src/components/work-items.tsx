import type {
  PortalInvoiceSubmission,
  PortalObligation,
  PortalRequest,
  PortalSentDocument,
} from '@nexmind/contracts';
import { Badge, type BadgeTone, EmptyState } from '@nexmind/ui';
import Link from 'next/link';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  obligationStatus,
  periodicity,
  requestKind,
  requestStatus,
  reviewStatus,
} from '@/lib/format';

const REVIEW_TONE: Record<string, BadgeTone> = {
  pendente: 'neutral',
  em_analise: 'info',
  aprovado: 'ok',
  aprovado_ressalvas: 'ok',
  rejeitado: 'critical',
  complementacao: 'warn',
};

export function RequestBadges({ r }: { r: PortalRequest }) {
  return (
    <span className="flex flex-wrap gap-1">
      <Badge tone={r.pending ? 'warn' : r.status === 'atendida' ? 'ok' : 'neutral'}>
        {requestStatus(r.status)}
      </Badge>
      {r.overdue ? <Badge tone="critical">Prazo vencido</Badge> : null}
    </span>
  );
}

export function ObligationBadges({ o }: { o: PortalObligation }) {
  return (
    <span className="flex flex-wrap gap-1">
      <Badge
        tone={
          o.status === 'cumprida'
            ? 'ok'
            : o.status === 'nao_cumprida'
              ? 'critical'
              : o.pending
                ? 'warn'
                : 'info'
        }
      >
        {obligationStatus(o.status)}
      </Badge>
      {o.overdue ? <Badge tone="critical">Prazo vencido</Badge> : null}
    </span>
  );
}

export function RequestList({ items, empty }: { items: PortalRequest[]; empty: string }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <p>
            <Link href={`/solicitacoes/${r.id}`} className="font-medium underline">
              {r.code} · {r.title}
            </Link>
            <span className="block text-xs text-fg-muted">
              {requestKind(r.kind)} · contrato {r.contractNumber} · prazo {formatDate(r.dueOn)}
            </span>
          </p>
          <RequestBadges r={r} />
        </li>
      ))}
    </ul>
  );
}

export function ObligationList({ items, empty }: { items: PortalObligation[]; empty: string }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((o) => (
        <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <p>
            <Link href={`/obrigacoes/${o.id}`} className="font-medium underline">
              {o.code} · {o.title}
            </Link>
            <span className="block text-xs text-fg-muted">
              {periodicity(o.periodicity)} · contrato {o.contractNumber} · prazo{' '}
              {formatDate(o.dueOn)}
            </span>
          </p>
          <ObligationBadges o={o} />
        </li>
      ))}
    </ul>
  );
}

/** Documentos que a empresa enviou, com o resultado da análise do órgão. */
export function SentDocumentList({ items, empty }: { items: PortalSentDocument[]; empty: string }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((d) => (
        <li key={d.id} className="flex flex-wrap items-start justify-between gap-2 p-4 text-sm">
          <div className="min-w-0">
            {d.fileStatus === 'stored' ? (
              <a href={`/documentos-enviados/${d.id}`} className="font-medium underline">
                {d.title}
              </a>
            ) : (
              <span className="font-medium">{d.title}</span>
            )}
            {d.version > 1 ? (
              <span className="text-xs text-fg-muted"> (versão {d.version})</span>
            ) : null}
            <p className="text-xs text-fg-muted">
              {d.fileName} · {formatDateTime(d.sentAt)}
              {d.sentBy ? `, por ${d.sentBy}` : ''}
              {d.request ? ` · ${d.request.code}` : ''}
              {d.obligation ? ` · ${d.obligation.code}` : ''}
              {d.measurement ? ` · medição ${d.measurement.code}` : ''}
              {!d.current ? ' · substituído por versão mais nova' : ''}
              {d.fileStatus === 'pending' ? ' · em verificação antivírus' : ''}
              {d.fileStatus === 'rejected' ? ' · barrado pelo antivírus' : ''}
            </p>
            {d.reviewReason ? (
              <p className="mt-1 text-xs text-fg">Motivo do órgão: {d.reviewReason}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={REVIEW_TONE[d.reviewStatus] ?? 'neutral'}>
              {reviewStatus(d.reviewStatus)}
            </Badge>
            {d.canReplace ? (
              <Link
                href={`/contratos/${d.contractId}/enviar-documento?substitui=${d.id}`}
                className="text-xs font-medium underline"
              >
                Enviar nova versão
              </Link>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Notas fiscais enviadas: o portal mostra só se o órgão já registrou, nunca o pagamento. */
export function InvoiceList({ items, empty }: { items: PortalInvoiceSubmission[]; empty: string }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((n) => (
        <li key={n.id} className="flex flex-wrap items-start justify-between gap-2 p-4 text-sm">
          <div className="min-w-0">
            {n.fileStatus === 'stored' ? (
              <a href={`/documentos-enviados/${n.documentId}`} className="font-medium underline">
                Nota {n.number}
                {n.series ? `/${n.series}` : ''}
              </a>
            ) : (
              <span className="font-medium">
                Nota {n.number}
                {n.series ? `/${n.series}` : ''}
              </span>
            )}{' '}
            <span className="text-fg-muted">· {formatMoney(n.declaredAmount)}</span>
            <p className="text-xs text-fg-muted">
              Emitida em {formatDate(n.issuedOn)} · enviada em {formatDateTime(n.sentAt)}
              {n.sentBy ? `, por ${n.sentBy}` : ''}
              {n.measurement ? ` · medição ${n.measurement.code}` : ''}
              {n.fileStatus === 'pending' ? ' · em verificação antivírus' : ''}
              {n.fileStatus === 'rejected' ? ' · barrada pelo antivírus' : ''}
            </p>
          </div>
          <Badge tone={n.registered ? 'ok' : 'neutral'}>
            {n.registered ? 'Registrada pelo órgão' : 'Aguardando registro'}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
