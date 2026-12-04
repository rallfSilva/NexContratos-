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
  CONTRACT_DOCUMENT_KINDS,
  type ContractDocument,
  type ContractDocumentKind,
  type ContractDocumentList,
  type ContractDocumentStatus,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  contractDocumentCancelSchema,
  contractDocumentInputSchema,
  contractDocumentListQuerySchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import { z } from 'zod';
import { ZodBody } from '../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../common/policy/access-policy.decorators';
import { fieldError } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { AuditService } from '../../core/audit/audit.service';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { FilesService } from '../../core/files/files.service';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';
import { ContractAccess } from './contract-access.service';
import { ContractTimeline } from './contract-timeline.service';

/** Corpo multipart: os metadados vêm em JSON no campo `dados` e o arquivo em `arquivo`. */
const documentMultipart = z.object({ dados: z.string().max(5000) });

interface DocumentRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  kind: ContractDocumentKind;
  title: string;
  description: string | null;
  document_date: string | null;
  version: number;
  supersedes_id: string | null;
  status: ContractDocumentStatus;
  status_reason: string | null;
  stage: ContractDocument['stage'];
  change_id: string | null;
  file_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: string;
  sha256: string | null;
  created_at: Date;
  created_by: string | null;
}

const DOCUMENT_COLUMNS = sql`
  d.id, d.contract_id, d.kind, d.title, d.description, d.document_date::text as document_date,
  d.version, d.supersedes_id, d.status, d.status_reason, d.stage, d.change_id, d.file_id, f.original_name as file_name,
  f.mime_type, f.size_bytes, f.sha256, d.created_at, cu.full_name as created_by`;

const DOCUMENT_JOINS = sql`
  join core.files f on f.tenant_id = d.tenant_id and f.id = d.file_id
  left join core.users cu on cu.id = d.created_by`;

const toDocument = (r: DocumentRow): ContractDocument => ({
  id: r.id,
  contractId: r.contract_id,
  kind: r.kind,
  title: r.title,
  description: r.description,
  documentDate: r.document_date,
  version: r.version,
  supersedesId: r.supersedes_id,
  status: r.status,
  statusReason: r.status_reason,
  stage: r.stage,
  changeId: r.change_id,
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
 * Documentos do contrato. O arquivo vai para o armazenamento de objetos (nunca URL pública) e
 * nada é apagado: uma nova versão substitui a anterior, que continua consultável, e um documento
 * lançado por engano é cancelado com motivo. Cada ação entra na linha do tempo.
 */
@ApiTags('Documentos do contrato')
@Controller({ version: '1' })
@RequireModule('contracts.core')
export class ContractDocumentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly files: FilesService,
  ) {}

  /** Documentos vigentes do contrato; `todas=true` inclui versões substituídas e canceladas. */
  @Get('contracts/:id/documents')
  @RequirePermission('contracts:document:read')
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Query() raw: unknown,
  ): Promise<ContractDocumentList> {
    const q = parseQuery(contractDocumentListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, contractId);
      const { rows } = await tx.execute<DocumentRow>(sql`
        select ${DOCUMENT_COLUMNS}
        from contracts.contract_documents d
        ${DOCUMENT_JOINS}
        where d.contract_id = ${contractId} and d.deleted_at is null
          and (${q.todas} or d.status = 'current')
        order by d.kind, d.title, d.version desc`);
      return { items: rows.map(toDocument) };
    });
  }

  /**
   * Inclui documento ou nova versão (multipart: `dados` com os metadados em JSON e `arquivo`
   * obrigatório, PDF, PNG ou JPEG de até 10 MB). Com `supersedesId`, a versão vigente indicada
   * passa a "substituída" e a nova recebe o número seguinte.
   */
  @Post('contracts/:id/documents')
  @RequirePermission('contracts:document:manage')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: DOCUMENT_MAX_BYTES + 1, files: 1 } }),
  )
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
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
    const body = parseBody(contractDocumentInputSchema, parsed);
    if (!file) fieldError('arquivo', 'anexe o arquivo do documento');
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.access.lockForWrite(
        tx,
        tenant,
        contractId,
        'contracts:document:manage',
      );
      if (contract.status === 'cancelled') {
        throw new ProblemException(
          'invalidState',
          'Contrato cancelado não recebe novos documentos.',
        );
      }

      if (body.changeId) {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.contract_changes
          where id = ${body.changeId} and contract_id = ${contractId}`);
        if (!rows[0]) fieldError('changeId', 'pedido de alteração deste contrato não encontrado');
      }
      let previous: { id: string; version: number; title: string } | undefined;
      if (body.supersedesId) {
        const { rows } = await tx.execute<{
          id: string;
          kind: string;
          version: number;
          status: string;
          title: string;
        }>(sql`
          select id, kind, version, status, title from contracts.contract_documents
          where id = ${body.supersedesId} and contract_id = ${contractId} and deleted_at is null
          for update`);
        const prev = rows[0];
        if (!prev) fieldError('supersedesId', 'documento deste contrato não encontrado');
        if (prev.status !== 'current')
          fieldError('supersedesId', 'só a versão vigente pode ser substituída');
        if (prev.kind !== body.kind)
          fieldError('kind', 'a nova versão deve ser do mesmo tipo do documento substituído');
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
          update contracts.contract_documents
          set status = 'superseded', status_reason = ${body.reason ?? null},
            updated_by = ${tenant.userId}
          where id = ${previous.id}`);
      }
      const { rows } = await tx
        .execute<{ id: string; version: number }>(
          sql`
          insert into contracts.contract_documents (tenant_id, contract_id, kind, title,
            description, document_date, file_id, version, supersedes_id, stage, change_id,
            created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.kind}, ${body.title},
            ${body.description ?? null}, ${body.documentDate ?? null}, ${stored.id},
            ${previous ? previous.version + 1 : 1}, ${previous?.id ?? null},
            ${body.stage ?? null}, ${body.changeId ?? null},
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
      const fileInfo = { id: stored.id, name: stored.name, sha256: stored.sha256 };
      await this.audit.record(tx, tenant, {
        action: previous ? 'contract_document.replaced' : 'contract_document.created',
        entityType: 'contract_document',
        entityId: doc.id,
        before: previous ? { documentId: previous.id, version: previous.version } : undefined,
        after: { contractId, ...body, reason: undefined, version: doc.version, file: fileInfo },
        reason: body.reason ?? undefined,
      });
      const kindLabel = CONTRACT_DOCUMENT_KINDS[body.kind];
      await this.timeline.record(
        tx,
        tenant,
        contractId,
        previous ? 'document_replaced' : 'document_added',
        previous
          ? `${kindLabel} "${body.title}" atualizado para a versão ${doc.version}: ${body.reason}`
          : `${kindLabel} "${body.title}" anexado`,
        {
          kind: body.kind,
          version: doc.version,
          replacedDocumentId: previous?.id,
          sha256: stored.sha256,
        },
        doc.id,
      );
      return { id: doc.id, version: doc.version, fileId: stored.id };
    });
  }

  /**
   * Cancela documento lançado por engano (com motivo). Se ele era a versão vigente de um
   * documento substituído, a versão anterior volta a valer.
   */
  @Post('contract-documents/:id/cancel')
  @RequirePermission('contracts:document:manage')
  @ZodBody(contractDocumentCancelSchema)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(contractDocumentCancelSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.load(tx, tenant, id);
      await this.access.lockForWrite(tx, tenant, doc.contract_id, 'contracts:document:manage');
      const { rows: locked } = await tx.execute<{ status: string }>(sql`
        select status from contracts.contract_documents where id = ${id} for update`);
      if (locked[0]?.status !== 'current') {
        throw new ProblemException('invalidState', 'Só a versão vigente pode ser cancelada.');
      }
      const { rows: used } = await tx.execute(sql`
        select 1 from contracts.contract_designations
        where act_document_id = ${id} and revoked_at is null limit 1`);
      if (used[0]) {
        throw new ProblemException(
          'invalidState',
          'Este documento é o ato de uma designação em vigor. Inclua uma nova versão no lugar.',
        );
      }
      await tx.execute(sql`
        update contracts.contract_documents
        set status = 'cancelled', status_reason = ${reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      if (doc.supersedes_id) {
        await tx.execute(sql`
          update contracts.contract_documents
          set status = 'current', status_reason = null, updated_by = ${tenant.userId}
          where id = ${doc.supersedes_id} and status = 'superseded'`);
      }
      await this.audit.record(tx, tenant, {
        action: 'contract_document.cancelled',
        entityType: 'contract_document',
        entityId: id,
        before: { status: 'current' },
        after: { status: 'cancelled', restoredDocumentId: doc.supersedes_id },
        reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        doc.contract_id,
        'document_cancelled',
        `${CONTRACT_DOCUMENT_KINDS[doc.kind]} "${doc.title}" (versão ${doc.version}) cancelado: ${reason}`,
        { kind: doc.kind, version: doc.version, restoredDocumentId: doc.supersedes_id },
        id,
      );
      return { id };
    });
  }

  /** Versões anteriores e posteriores do mesmo documento (cadeia de substituição). */
  @Get('contract-documents/:id/versions')
  @RequirePermission('contracts:document:read')
  versions(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ContractDocumentList> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.load(tx, tenant, id);
      const { rows } = await tx.execute<DocumentRow>(sql`
        with recursive back as (
          select id, supersedes_id from contracts.contract_documents where id = ${id}
          union all
          select p.id, p.supersedes_id from contracts.contract_documents p
          join back b on p.id = b.supersedes_id
        ), fwd as (
          select id from contracts.contract_documents where id = ${id}
          union all
          select n.id from contracts.contract_documents n join fwd f on n.supersedes_id = f.id
        )
        select ${DOCUMENT_COLUMNS}
        from contracts.contract_documents d
        ${DOCUMENT_JOINS}
        where d.id in (select id from back union select id from fwd) and d.deleted_at is null
        order by d.version desc`);
      return { items: rows.map(toDocument) };
    });
  }

  /** Baixa o arquivo (streaming do armazenamento, nunca URL pública). */
  @Get('contract-documents/:id/file')
  @RequirePermission('contracts:document:read')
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

  /** Documento de um contrato visível ao usuário (404 fora do alcance). */
  private async load(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const { rows } = await tx.execute<DocumentRow>(sql`
      select ${DOCUMENT_COLUMNS}
      from contracts.contract_documents d
      ${DOCUMENT_JOINS}
      where d.id = ${id} and d.deleted_at is null`);
    const doc = rows[0];
    if (!doc) throw new ProblemException('notFound', 'Documento não encontrado.');
    await this.access.findVisible(tx, tenant, doc.contract_id);
    return doc;
  }
}
