import { CONTRACTOR_REVIEW_STATUS, type ContractorDocument } from '@nexmind/contracts';
import { Badge, EmptyState } from '@nexmind/ui';
import { formatDateTime } from '@/lib/format';
import { REVIEW_TONE } from '@/lib/portal-ui';
import { DocumentReviewDialog } from './work-forms';

/** Documentos enviados pela contratada, com a análise e o download. */
export function ContractorDocsList({
  contractId,
  documents,
  canReview,
  empty,
}: {
  contractId: string;
  documents: ContractorDocument[];
  canReview: boolean;
  empty: string;
}) {
  if (documents.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {documents.map((d) => (
        <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm">
          <div className="min-w-0">
            <a href={`/contratos/documentos/${d.id}/arquivo`} className="font-medium underline">
              {d.title}
            </a>
            {d.version > 1 ? (
              <span className="text-xs text-fg-muted"> (versão {d.version})</span>
            ) : null}
            <p className="text-xs text-fg-muted">
              {d.fileName} · enviado por {d.sentBy ?? 'contratada'} em {formatDateTime(d.sentAt)}
              {d.request ? ` · ${d.request.code}` : ''}
              {d.obligation ? ` · ${d.obligation.code}` : ''}
              {d.measurement ? ` · ${d.measurement.code}` : ''}
              {!d.current ? ' · substituído por versão mais nova' : ''}
              {d.fileStatus !== 'stored' ? ' · em verificação antivírus' : ''}
            </p>
            {d.reviewReason ? (
              <p className="mt-1 text-xs text-fg-muted">
                Análise de {d.reviewedBy ?? '—'}: {d.reviewReason}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={REVIEW_TONE[d.reviewStatus] ?? 'neutral'}>
              {CONTRACTOR_REVIEW_STATUS[d.reviewStatus]}
            </Badge>
            {canReview && d.current && ['pendente', 'em_analise'].includes(d.reviewStatus) ? (
              <DocumentReviewDialog contractId={contractId} id={d.id} title={d.title} />
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
