/// <reference types="multer" />
import {
  type ContractorDocument,
  PORTAL_ATTACHMENT_MAX_FILES,
  PORTAL_DOCUMENT_MAX_BYTES,
  type PortalSentDocument,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { fieldError } from '../../../common/problem/db-errors';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import type { FilesService } from '../../../core/files/files.service';
import { PORTAL_ATTACHMENT_MIME_TYPES } from './portal-attachments';

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

interface DocRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  title: string;
  description: string | null;
  kind: string;
  version: number;
  status: string;
  review_status: ContractorDocument['reviewStatus'];
  review_reason: string | null;
  reviewed_at: Date | null;
  reviewed_by: string | null;
  created_at: Date;
  sent_by: string | null;
  file_name: string;
  file_status: string;
  size_bytes: string;
  request_id: string | null;
  request_number: number | null;
  obligation_id: string | null;
  obligation_number: number | null;
  measurement_id: string | null;
  measurement_code: string | null;
}

/** Documentos enviados pela contratada, com a situação da análise e o último parecer. */
export async function contractorDocuments(tx: Transaction, where: SQL): Promise<DocRow[]> {
  const { rows } = await tx.execute<DocRow>(sql`
    select d.id, d.contract_id, d.title, d.description, d.kind, d.version, d.status,
      coalesce(di.review_status, 'pendente') as review_status, r.reason as review_reason,
      r.created_at as reviewed_at, ru.full_name as reviewed_by, d.created_at,
      pa.full_name as sent_by, f.original_name as file_name, f.status as file_status,
      f.size_bytes, d.request_id, rq.number as request_number, d.obligation_id,
      ob.number as obligation_number, d.measurement_id,
      me.number || '/' || me.year as measurement_code
    from contracts.contract_documents d
    join core.files f on f.tenant_id = d.tenant_id and f.id = d.file_id
    left join contracts.document_index di on di.contract_document_id = d.id
    left join contracts.portal_document_reviews r on r.tenant_id = d.tenant_id and r.document_id = d.id
    left join core.users ru on ru.id = r.reviewed_by
    left join contracts.portal_accounts pa on pa.tenant_id = d.tenant_id and pa.id = d.portal_account_id
    left join contracts.contractor_requests rq on rq.tenant_id = d.tenant_id and rq.id = d.request_id
    left join contracts.contract_obligations ob on ob.tenant_id = d.tenant_id and ob.id = d.obligation_id
    left join contracts.contract_measurements me on me.tenant_id = d.tenant_id and me.id = d.measurement_id
    where d.portal_account_id is not null and d.deleted_at is null and d.status <> 'cancelled'
      and ${where}
    order by d.created_at desc, d.id
    limit 300`);
  return rows;
}

const links = (r: DocRow) => ({
  request: r.request_id ? { id: r.request_id, code: `SOL-${r.request_number}` } : null,
  obligation: r.obligation_id ? { id: r.obligation_id, code: `OBR-${r.obligation_number}` } : null,
  measurement: r.measurement_id
    ? { id: r.measurement_id, code: `Medição ${r.measurement_code}` }
    : null,
});

export const toContractorDocument = (r: DocRow): ContractorDocument => ({
  id: r.id,
  title: r.title,
  description: r.description,
  kind: r.kind,
  version: r.version,
  current: r.status === 'current',
  reviewStatus: r.review_status,
  reviewReason: r.review_reason,
  reviewedAt: iso(r.reviewed_at),
  reviewedBy: r.reviewed_by,
  sentAt: iso(r.created_at)!,
  sentBy: r.sent_by,
  fileName: r.file_name,
  fileStatus: r.file_status,
  sizeBytes: Number(r.size_bytes),
  ...links(r),
});

/** Visão da contratada: sem o nome de quem analisou (só o resultado e o motivo). */
export const toPortalDocument = (r: DocRow, canAct: boolean): PortalSentDocument => ({
  id: r.id,
  contractId: r.contract_id,
  title: r.title,
  description: r.description,
  version: r.version,
  current: r.status === 'current',
  reviewStatus: r.review_status,
  reviewReason: r.review_reason,
  sentAt: iso(r.created_at)!,
  sentBy: r.sent_by,
  fileName: r.file_name,
  fileStatus: r.file_status,
  ...links(r),
  canReplace:
    canAct && r.status === 'current' && ['rejeitado', 'complementacao'].includes(r.review_status),
});

/**
 * Grava os arquivos da contratada como documentos do contrato (origem portal), cada um com a
 * análise "pendente". Envio não é aprovação: quem aprova é o servidor.
 */
export async function storeContractorDocuments(
  tx: Transaction,
  tenant: TenantRequestContext,
  files: FilesService,
  uploads: Express.Multer.File[],
  link: {
    contractId: string;
    accountId: string;
    kind:
      | 'documento_contratada'
      | 'resposta_solicitacao'
      | 'comprovacao_obrigacao'
      | 'documento_medicao'
      | 'nota_fiscal';
    title: (name: string) => string;
    description?: string | null;
    requestId?: string | null;
    obligationId?: string | null;
    measurementId?: string | null;
    replaces?: { id: string; version: number } | null;
  },
): Promise<string[]> {
  if (uploads.length > PORTAL_ATTACHMENT_MAX_FILES) {
    fieldError('arquivos', `no máximo ${PORTAL_ATTACHMENT_MAX_FILES} arquivos`);
  }
  const ids: string[] = [];
  for (const f of uploads) {
    const name = Buffer.from(f.originalname, 'latin1').toString('utf8');
    const stored = await files.store(
      tx,
      tenant,
      { buffer: f.buffer, originalName: name },
      {
        allowed: PORTAL_ATTACHMENT_MIME_TYPES,
        maxBytes: PORTAL_DOCUMENT_MAX_BYTES,
        field: 'arquivos',
        origin: 'external',
      },
    );
    if (link.replaces) {
      await tx.execute(sql`
        update contracts.contract_documents
        set status = 'superseded', status_reason = 'Nova versão enviada pela contratada',
          updated_by = ${link.accountId}
        where id = ${link.replaces.id} and status = 'current'`);
    }
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into contracts.contract_documents (tenant_id, contract_id, kind, title, description,
        file_id, version, supersedes_id, portal_account_id, request_id, obligation_id,
        measurement_id, created_by, updated_by)
      values (${tenant.tenantId}, ${link.contractId}, ${link.kind}, ${link.title(name).slice(0, 200)},
        ${link.description ?? null}, ${stored.id}, ${link.replaces ? link.replaces.version + 1 : 1},
        ${link.replaces?.id ?? null}, ${link.accountId}, ${link.requestId ?? null},
        ${link.obligationId ?? null}, ${link.measurementId ?? null}, ${link.accountId},
        ${link.accountId})
      returning id`);
    const id = rows[0]!.id;
    // A linha do índice nasce pelo gatilho do cadastro; a análise começa "pendente". A nota
    // fiscal não passa por esta análise: segue o registro e o atesto do financeiro.
    if (link.kind !== 'nota_fiscal') {
      await tx.execute(sql`
        update contracts.document_index set review_status = 'pendente',
          updated_by = ${link.accountId}
        where contract_document_id = ${id}`);
    }
    ids.push(id);
  }
  return ids;
}

/** Aviso no sistema para gestor e fiscais com designação vigente no contrato. */
export async function notifyContractTeam(
  tx: Transaction,
  tenant: TenantRequestContext,
  contractId: string,
  title: string,
  href: string,
): Promise<void> {
  await tx.execute(sql`
    insert into core.notifications (tenant_id, user_id, type, title, payload, channel)
    select distinct ${tenant.tenantId}::uuid, m.user_id, 'contratos.portal_contratada',
      ${title.slice(0, 200)}, ${JSON.stringify({ href })}::jsonb, 'in_app'
    from contracts.contract_designations d
    join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
    where d.contract_id = ${contractId} and d.revoked_at is null
      and d.starts_on <= current_date and (d.ends_on is null or d.ends_on >= current_date)
      and m.status = 'active'`);
}

/** Data de hoje em Brasília, para prazos (data civil). */
export const TODAY = sql`(now() at time zone 'America/Sao_Paulo')::date`;
