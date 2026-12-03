import type { EvidenceFileStatus, EvidenceStatus, EvidenceSummary } from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';

interface EvidenceRow extends Record<string, unknown> {
  id: string;
  description: string | null;
  checklist_item_id: string | null;
  file_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: string;
  sha256: string;
  file_status: EvidenceFileStatus;
  received_sha256: string;
  captured_at: Date | null;
  location_consent: boolean;
  latitude: string | null;
  longitude: string | null;
  location_accuracy_m: string | null;
  metadata: Record<string, unknown>;
  status: EvidenceStatus;
  status_reason: string | null;
  created_at: Date;
  created_by_name: string;
}

/** Evidências que atendem ao filtro (`e` é a evidência), da mais antiga para a mais nova. */
export async function listEvidences(tx: Transaction, where: SQL): Promise<EvidenceSummary[]> {
  const { rows } = await tx.execute<EvidenceRow>(sql`
    select e.id, e.description, r.template_item_id as checklist_item_id, e.file_id,
      f.original_name as file_name, f.mime_type, f.size_bytes, f.sha256, f.status as file_status,
      e.received_sha256, e.captured_at, e.location_consent, e.latitude::text as latitude,
      e.longitude::text as longitude, e.location_accuracy_m::text as location_accuracy_m,
      e.metadata, e.status, e.status_reason, e.created_at, u.full_name as created_by_name
    from contracts.inspection_evidences e
    join core.files f on f.tenant_id = e.tenant_id and f.id = e.file_id
    left join contracts.inspection_checklist_responses r
      on r.tenant_id = e.tenant_id and r.id = e.checklist_response_id
    left join core.users u on u.id = e.created_by
    where ${where}
    order by e.created_at, e.id`);
  return rows.map(toEvidence);
}

/** Filtro das evidências de uma inspeção: as dela e as das respostas do seu checklist. */
export const inspectionEvidenceFilter = (inspectionId: string) => sql`
  (e.inspection_id = ${inspectionId} or e.checklist_response_id in (
    select id from contracts.inspection_checklist_responses where inspection_id = ${inspectionId}))`;

const toEvidence = (r: EvidenceRow): EvidenceSummary => ({
  id: r.id,
  description: r.description,
  checklistItemId: r.checklist_item_id,
  file: {
    id: r.file_id,
    name: r.file_name,
    mimeType: r.mime_type,
    sizeBytes: Number(r.size_bytes),
    sha256: r.sha256,
    status: r.file_status,
  },
  receivedSha256: r.received_sha256,
  capturedAt: r.captured_at ? new Date(r.captured_at).toISOString() : null,
  location:
    r.latitude !== null && r.longitude !== null
      ? {
          latitude: Number(r.latitude),
          longitude: Number(r.longitude),
          accuracyM: r.location_accuracy_m === null ? null : Number(r.location_accuracy_m),
        }
      : null,
  locationConsent: r.location_consent,
  metadata: r.metadata,
  status: r.status,
  statusReason: r.status_reason,
  createdAt: new Date(r.created_at).toISOString(),
  createdBy: r.created_by_name,
});
