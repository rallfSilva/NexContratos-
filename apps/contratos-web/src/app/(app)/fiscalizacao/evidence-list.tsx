import { EVIDENCE_STATUS, FILE_STATUS, type EvidenceSummary } from '@nexmind/contracts';
import { Badge } from '@nexmind/ui';
import { ReasonAction } from '@/components/reason-action';
import { formatDateTime } from '@/lib/format';
import { cancelEvidence } from './actions';

const PREVIEW = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Evidências de um registro: prévia das fotos, hash do arquivo recebido e cancelamento. */
export function EvidenceList({
  evidences,
  back,
  canCancel,
  questionOf,
}: {
  evidences: EvidenceSummary[];
  back: string;
  canCancel: boolean;
  /** Número da pergunta do roteiro a que a evidência se refere (inspeções). */
  questionOf?: (checklistItemId: string | null) => number | undefined;
}) {
  if (evidences.length === 0) {
    return <p className="p-5 text-sm text-fg-muted">Nenhuma evidência anexada.</p>;
  }
  return (
    <>
      <ul className="grid gap-4 p-5 sm:grid-cols-2">
        {evidences.map((e) => {
          const href = `/fiscalizacao/evidencias/${e.id}/arquivo`;
          const available = e.file.status === 'stored' && e.status === 'ativa';
          const question = questionOf?.(e.checklistItemId);
          return (
            <li
              key={e.id}
              className={`rounded-lg border border-line p-3 ${e.status === 'cancelada' ? 'opacity-60' : ''}`}
            >
              {available && PREVIEW.has(e.file.mimeType) ? (
                // eslint-disable-next-line @next/next/no-img-element -- arquivo privado servido pelo proxy autenticado
                <img
                  src={href}
                  alt={e.description ?? e.file.name}
                  loading="lazy"
                  className="mb-2 h-40 w-full rounded-md bg-hover/30 object-contain"
                />
              ) : null}
              <p className="text-sm font-medium text-fg">
                {available ? (
                  <a href={href} className="text-primary hover:underline">
                    {e.file.name}
                  </a>
                ) : (
                  e.file.name
                )}
              </p>
              {e.description ? <p className="text-sm text-fg-muted">{e.description}</p> : null}
              <p className="mt-1 text-xs text-fg-muted">
                {formatDateTime(e.createdAt)} · {e.createdBy}
                {question ? ` · pergunta ${question}` : ''}
                {e.location
                  ? ` · local ${e.location.latitude.toFixed(5)}, ${e.location.longitude.toFixed(5)}`
                  : ''}
              </p>
              <p
                className="mt-1 font-mono text-[11px] break-all text-fg-subtle"
                title="SHA-256 do arquivo recebido"
              >
                SHA-256 {e.receivedSha256}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {e.status === 'cancelada' ? (
                  <Badge tone="neutral">{EVIDENCE_STATUS.cancelada}</Badge>
                ) : e.file.status !== 'stored' ? (
                  <Badge tone={e.file.status === 'rejected' ? 'critical' : 'info'}>
                    {FILE_STATUS[e.file.status]}
                  </Badge>
                ) : null}
                {canCancel && e.status === 'ativa' ? (
                  <ReasonAction
                    action={cancelEvidence}
                    fields={{ id: e.id, back }}
                    label="Cancelar"
                    variant="ghost"
                    title="Cancelar evidência"
                    description="A evidência continua no histórico, marcada como cancelada."
                    confirmLabel="Cancelar evidência"
                  />
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {evidences.some((e) => e.status === 'cancelada') ? (
        <p className="border-t border-line px-5 py-3 text-xs text-fg-muted">
          Evidências canceladas continuam listadas para o histórico.
        </p>
      ) : null}
    </>
  );
}
