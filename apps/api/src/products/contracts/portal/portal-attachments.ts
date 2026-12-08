/// <reference types="multer" />
import { StreamableFile } from '@nestjs/common';
import {
  PORTAL_ATTACHMENT_MAX_BYTES,
  PORTAL_ATTACHMENT_MAX_FILES,
  type PortalAttachment,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import type { Readable } from 'node:stream';
import { fieldError } from '../../../common/problem/db-errors';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { MIME } from '../../../core/files/file-type';
import type { FilesService } from '../../../core/files/files.service';

/** Formatos aceitos da contratada (o tipo é conferido pelo conteúdo; Office com macro é recusado). */
export const PORTAL_ATTACHMENT_MIME_TYPES = [
  MIME.pdf,
  MIME.png,
  MIME.jpeg,
  MIME.docx,
  MIME.xlsx,
  MIME.odt,
  MIME.ods,
] as const;

/** Grava os anexos da contratada ligados à comunicação (origem externa: passa pelo antivírus). */
export async function storePortalAttachments(
  tx: Transaction,
  tenant: TenantRequestContext,
  files: FilesService,
  uploads: Express.Multer.File[],
  link: { contractId: string; communicationId: string; accountId: string },
): Promise<number> {
  if (uploads.length > PORTAL_ATTACHMENT_MAX_FILES) {
    fieldError('arquivos', `no máximo ${PORTAL_ATTACHMENT_MAX_FILES} arquivos`);
  }
  for (const f of uploads) {
    const stored = await files.store(
      tx,
      tenant,
      {
        buffer: f.buffer,
        originalName: Buffer.from(f.originalname, 'latin1').toString('utf8'),
      },
      {
        allowed: PORTAL_ATTACHMENT_MIME_TYPES,
        maxBytes: PORTAL_ATTACHMENT_MAX_BYTES,
        field: 'arquivos',
        origin: 'external',
      },
    );
    await tx.execute(sql`
      insert into contracts.portal_communication_attachments
        (tenant_id, contract_id, communication_id, file_id, account_id, created_by, updated_by)
      values (${tenant.tenantId}, ${link.contractId}, ${link.communicationId}, ${stored.id},
        ${link.accountId}, ${link.accountId}, ${link.accountId})`);
  }
  return uploads.length;
}

/** Anexos da contratada numa comunicação, do mais antigo para o mais novo. */
export async function portalAttachments(
  tx: Transaction,
  communicationId: string,
): Promise<PortalAttachment[]> {
  const { rows } = await tx.execute<{
    id: string;
    original_name: string;
    size_bytes: string;
    status: string;
    created_at: Date;
    full_name: string;
  }>(sql`
    select a.id, f.original_name, f.size_bytes, f.status, a.created_at, pa.full_name
    from contracts.portal_communication_attachments a
    join core.files f on f.tenant_id = a.tenant_id and f.id = a.file_id
    join contracts.portal_accounts pa on pa.tenant_id = a.tenant_id and pa.id = a.account_id
    where a.communication_id = ${communicationId}
    order by a.created_at, a.id`);
  return rows.map((r) => ({
    id: r.id,
    name: r.original_name,
    sizeBytes: Number(r.size_bytes),
    status: r.status,
    sentAt: new Date(r.created_at).toISOString(),
    sentBy: r.full_name,
  }));
}

/** Entrega um arquivo como download (nunca exibido no navegador, sem cache). */
export function streamFile(
  res: Response,
  file: { stream: Readable; name: string; mimeType: string; sizeBytes: number },
): StreamableFile {
  res.setHeader('content-type', file.mimeType);
  res.setHeader('content-length', String(file.sizeBytes));
  res.setHeader(
    'content-disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
  );
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('cache-control', 'no-store');
  return new StreamableFile(file.stream);
}
