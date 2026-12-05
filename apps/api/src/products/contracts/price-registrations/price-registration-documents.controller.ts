/// <reference types="multer" />
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  PR_DOCUMENT_KINDS,
  type PrDocument,
  type PrDocumentKind,
  prDocumentCancelSchema,
  prDocumentInputSchema,
  prDocumentListQuerySchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import { z } from 'zod';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { PR_READ, PriceRegistrationAccess } from './shared';

const DOC_MANAGE = 'contracts:document:manage';

const documentMultipart = z.object({ dados: z.string().max(5000) });

interface DocumentRow extends Record<string, unknown> {
  id: string;
  price_registration_id: string;
  request_id: string | null;
  kind: PrDocumentKind;
  title: string;
  description: string | null;
  document_date: string | null;
  version: number;
  supersedes_id: string | null;
  status: PrDocument['status'];
  status_reason: string | null;
  stage: PrDocument['stage'];
  publication_vehicle: string | null;
  publication_reference: string | null;
  file_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: string;
  sha256: string | null;
  created_at: Date;
  created_by: string | null;
}

const COLUMNS = sql`
  d.id, d.price_registration_id, d.request_id, d.kind, d.title, d.description,
  d.document_date::text as document_date, d.version, d.supersedes_id, d.status, d.status_reason,
  d.stage, d.publication_vehicle, d.publication_reference, d.file_id,
  f.original_name as file_name, f.mime_type, f.size_bytes, f.sha256, d.created_at,
  cu.full_name as created_by`;

const JOINS = sql`
  join core.files f on f.tenant_id = d.tenant_id and f.id = d.file_id
  left join core.users cu on cu.id = d.created_by`;

const toDocument = (r: DocumentRow): PrDocument => ({
  id: r.id,
  priceRegistrationId: r.price_registration_id,
  requestId: r.request_id,
  kind: r.kind,
  title: r.title,
  description: r.description,
  documentDate: r.document_date,
  version: r.version,
  supersedesId: r.supersedes_id,
  status: r.status,
  statusReason: r.status_reason,
  stage: r.stage,
  publicationVehicle: r.publication_vehicle,
  publicationReference: r.publication_reference,
  file: {
    id: r.file_id,
    name: r.file_name,
    mimeType: r.mime_type,
    sizeBytes: Number(r.size_bytes),
    sha256: r.sha256,
  },
  createdAt: new Date(r.created_at).toISOString(),
  createdBy: r.created_by,
});

/**
 * Documentos da ata e dos procedimentos (fase 08, entrega 5), com o mesmo comportamento dos
 * documentos do contrato: arquivo no armazenamento de objetos, versão que substitui a anterior,
 * cancelamento com motivo e nada apagado. A publicação guarda veículo e referência informados.
 */
@ApiTags('Atas de registro de preços')
@Controller({ version: '1' })
@RequireModule('contracts.price_registration')
export class PriceRegistrationDocumentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: PriceRegistrationAccess,
    private readonly files: FilesService,
  ) {}

  /** Documentos vigentes da ata; `todas=true` inclui substituídos e cancelados. */
  @Get('price-registrations/:id/documents')
  @RequirePermission(PR_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() raw: unknown,
  ): Promise<{ items: PrDocument[] }> {
    const q = parseQuery(prDocumentListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, id);
      const { rows } = await tx.execute<DocumentRow>(sql`
        select ${COLUMNS}
        from contracts.price_registration_documents d
        ${JOINS}
        where d.price_registration_id = ${id} and d.deleted_at is null
          and (${q.todas} or d.status = 'current')
          ${q.requestId ? sql`and d.request_id = ${q.requestId}` : sql``}
        order by d.kind, d.title, d.version desc`);
      return { items: rows.map(toDocument) };
    });
  }

  /** Inclui documento ou nova versão (multipart: `dados` em JSON e `arquivo`). */
  @Post('price-registrations/:id/documents')
  @RequirePermission(DOC_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: DOCUMENT_MAX_BYTES + 1, files: 1 } }),
  )
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const { dados } = parseBody(documentMultipart, raw);
    let parsed: unknown;
    try {
      parsed = JSON.parse(dados);
    } catch {
      fieldError('dados', 'metadados do documento em formato inválido');
    }
    const body = parseBody(prDocumentInputSchema, parsed);
    if (!file) fieldError('arquivo', 'anexe o arquivo do documento');
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, DOC_MANAGE);
      if (pr.status === 'cancelada') {
        throw new ProblemException('invalidState', 'Ata cancelada não recebe novos documentos.');
      }
      if (body.requestId) {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.price_registration_requests
          where id = ${body.requestId} and price_registration_id = ${id}`);
        if (!rows[0]) fieldError('requestId', 'procedimento desta ata não encontrado');
      }
      if (body.kind === 'publicacao' && !body.publicationVehicle) {
        fieldError('publicationVehicle', 'informe o veículo da publicação');
      }
      let previous: { id: string; version: number } | undefined;
      if (body.supersedesId) {
        const { rows } = await tx.execute<{
          id: string;
          kind: string;
          version: number;
          status: string;
        }>(sql`
          select id, kind, version, status from contracts.price_registration_documents
          where id = ${body.supersedesId} and price_registration_id = ${id} and deleted_at is null
          for update`);
        const prev = rows[0];
        if (!prev) fieldError('supersedesId', 'documento desta ata não encontrado');
        if (prev.status !== 'current') {
          fieldError('supersedesId', 'só a versão vigente pode ser substituída');
        }
        if (prev.kind !== body.kind) {
          fieldError('kind', 'a nova versão deve ser do mesmo tipo do documento substituído');
        }
        if (!body.reason) fieldError('reason', 'informe o motivo da nova versão');
        previous = prev;
      }
      const stored = await this.files.store(
        tx,
        tenant,
        {
          buffer: file.buffer,
          originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        },
        { allowed: DOCUMENT_MIME_TYPES, maxBytes: DOCUMENT_MAX_BYTES },
      );
      if (previous) {
        await tx.execute(sql`
          update contracts.price_registration_documents
          set status = 'superseded', status_reason = ${body.reason ?? null},
            updated_by = ${tenant.userId}
          where id = ${previous.id}`);
      }
      const { rows } = await tx
        .execute<{ id: string; version: number }>(
          sql`
          insert into contracts.price_registration_documents (tenant_id, price_registration_id,
            request_id, kind, title, description, document_date, file_id, version, supersedes_id,
            stage, publication_vehicle, publication_reference, created_by, updated_by)
          values (${tenant.tenantId}, ${id}, ${body.requestId ?? null}, ${body.kind}, ${body.title},
            ${body.description ?? null}, ${body.documentDate ?? null}, ${stored.id},
            ${previous ? previous.version + 1 : 1}, ${previous?.id ?? null}, ${body.stage ?? null},
            ${body.publicationVehicle ?? null}, ${body.publicationReference ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id, version`,
        )
        .catch((error: unknown) => {
          if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
            throw new ProblemException(
              'conflict',
              'Outra pessoa acabou de incluir uma nova versão deste documento. Atualize a página.',
            );
          }
          throw error;
        });
      const doc = rows[0]!;
      await this.audit.record(tx, tenant, {
        action: previous ? 'pr_document.replaced' : 'pr_document.created',
        entityType: 'pr_document',
        entityId: doc.id,
        before: previous ? { documentId: previous.id, version: previous.version } : undefined,
        after: {
          priceRegistrationId: id,
          ...body,
          reason: undefined,
          version: doc.version,
          file: { id: stored.id, name: stored.name, sha256: stored.sha256 },
          label: PR_DOCUMENT_KINDS[body.kind],
        },
        reason: body.reason ?? undefined,
      });
      return { id: doc.id, version: doc.version, fileId: stored.id };
    });
  }

  /** Cancela documento lançado por engano; a versão anterior volta a valer. */
  @Post('price-registration-documents/:id/cancel')
  @RequirePermission(DOC_MANAGE)
  @ZodBody(prDocumentCancelSchema)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(prDocumentCancelSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.load(tx, tenant, id);
      await this.access.lockForWrite(tx, tenant, doc.price_registration_id, DOC_MANAGE);
      const { rows: locked } = await tx.execute<{ status: string }>(sql`
        select status from contracts.price_registration_documents where id = ${id} for update`);
      if (locked[0]?.status !== 'current') {
        throw new ProblemException('invalidState', 'Só a versão vigente pode ser cancelada.');
      }
      await tx.execute(sql`
        update contracts.price_registration_documents
        set status = 'cancelled', status_reason = ${reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      if (doc.supersedes_id) {
        await tx.execute(sql`
          update contracts.price_registration_documents
          set status = 'current', status_reason = null, updated_by = ${tenant.userId}
          where id = ${doc.supersedes_id} and status = 'superseded'`);
      }
      await this.audit.record(tx, tenant, {
        action: 'pr_document.cancelled',
        entityType: 'pr_document',
        entityId: id,
        before: { status: 'current' },
        after: { status: 'cancelled', restoredDocumentId: doc.supersedes_id },
        reason,
      });
      return { id };
    });
  }

  /** Baixa o arquivo (streaming do armazenamento, nunca URL pública). */
  @Get('price-registration-documents/:id/file')
  @RequirePermission(PR_READ)
  async download(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.load(tx, tenant, id);
      return this.files.open(tx, doc.file_id);
    });
    res.setHeader('content-type', file.mimeType);
    res.setHeader('content-length', String(file.sizeBytes));
    res.setHeader(
      'content-disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    res.setHeader('x-content-type-options', 'nosniff');
    return new StreamableFile(file.stream);
  }

  /** Documento de uma ata visível ao usuário (404 fora do alcance). */
  private async load(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const { rows } = await tx.execute<DocumentRow>(sql`
      select ${COLUMNS}
      from contracts.price_registration_documents d
      ${JOINS}
      where d.id = ${id} and d.deleted_at is null`);
    const doc = rows[0];
    if (!doc) throw new ProblemException('notFound', 'Documento não encontrado.');
    await this.access.findVisible(tx, tenant, doc.price_registration_id);
    return doc;
  }
}
