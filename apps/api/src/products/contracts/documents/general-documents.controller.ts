/// <reference types="multer" />
import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  GENERAL_DOCUMENT_KINDS,
  documentReasonSchema,
  generalDocumentInputSchema,
  generalDocumentVersionSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { z } from 'zod';
import { z as zod } from 'zod';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError, isUniqueViolation, mapConstraint } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AccessService } from '../../../core/access/access.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { DOCUMENT_MANAGE, DOCUMENT_RESTRICTED, DocumentAccess } from './document-access.service';

const multipart = zod.object({ dados: zod.string().max(10000) });

function parseMultipart<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const { dados } = parseBody(multipart, raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(dados);
  } catch {
    fieldError('dados', 'metadados do documento em formato inválido');
  }
  return parseBody(schema, parsed);
}

const tagsLiteral = (tags: string[]) =>
  `{${[...new Set(tags)].map((t) => `"${t.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`;

/**
 * Documentos avulsos (fase 10): o que não pertence a contrato, fornecedor, ata ou fiscalização.
 * Mesmo comportamento dos documentos do contrato: versão nova substitui a vigente (com
 * justificativa), cancelamento com motivo devolve a vigência à versão anterior, nada é apagado.
 */
@ApiTags('Gestão documental')
@Controller({ version: '1' })
@RequireModule('contracts.documents')
export class GeneralDocumentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly documents: DocumentAccess,
    private readonly files: FilesService,
  ) {}

  /** Inclui documento avulso (multipart: `dados` com os metadados em JSON e `arquivo`). */
  @Post('general-documents')
  @RequirePermission(DOCUMENT_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: DOCUMENT_MAX_BYTES + 1, files: 1 } }),
  )
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ id: string; documentId: string; protocol: string }> {
    const body = parseMultipart(generalDocumentInputSchema, raw);
    if (!file) fieldError('arquivo', 'anexe o arquivo do documento');
    if (body.accessLevel === 'sigiloso' && (body.accessBasis ?? '').length < 3) {
      fieldError('accessBasis', 'informe a fundamentação legal do sigilo');
    }
    return this.tenantDb.run(tenant, async (tx) => {
      await this.assertUnitScope(tx, tenant, body.organizationalUnitId ?? null);
      if (body.accessLevel && body.accessLevel !== 'interno') {
        const perms = await this.documents.permissions(tx, tenant);
        if (!perms.has(DOCUMENT_RESTRICTED)) {
          throw new ProblemException(
            'permissionDenied',
            'Só quem consulta documentos restritos pode incluir documento restrito ou sigiloso.',
            { permission: DOCUMENT_RESTRICTED },
          );
        }
      }
      if (body.categoryId) {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.document_categories where id = ${body.categoryId} and active`);
        if (!rows[0]) fieldError('categoryId', 'categoria não encontrada ou inativa');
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
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.general_documents (tenant_id, kind, title, description,
            document_number, process_number, document_date, valid_until, organizational_unit_id,
            file_id, created_by, updated_by)
          values (${tenant.tenantId}, ${body.kind}, ${body.title}, ${body.description ?? null},
            ${body.documentNumber ?? null}, ${body.processNumber ?? null},
            ${body.documentDate ?? null}, ${body.validUntil ?? null},
            ${body.organizationalUnitId ?? null}, ${stored.id}, ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) =>
          mapConstraint(e, {
            general_documents_period_check: {
              field: 'validUntil',
              message: 'a validade não pode ser anterior à data do documento',
            },
            general_documents_unit_fk: {
              field: 'organizationalUnitId',
              message: 'unidade não encontrada',
            },
          }),
        );
      const id = rows[0]!.id;
      const { rows: idx } = await tx.execute<{ id: string; protocol: string }>(sql`
        select id, protocol from contracts.document_index where general_document_id = ${id}`);
      const index = idx[0]!;
      if (body.categoryId || body.tags?.length || body.accessLevel) {
        await tx.execute(sql`
          update contracts.document_index set
            category_id = coalesce(${body.categoryId ?? null}::uuid, category_id),
            tags = ${tagsLiteral(body.tags ?? [])}::text[],
            access_level = ${body.accessLevel ?? 'interno'},
            access_basis = ${body.accessBasis ?? null}
          where id = ${index.id}`);
      }
      await this.audit.record(tx, tenant, {
        action: 'general_document.created',
        entityType: 'document',
        entityId: index.id,
        after: {
          generalDocumentId: id,
          protocol: index.protocol,
          ...body,
          label: GENERAL_DOCUMENT_KINDS[body.kind],
          file: { id: stored.id, name: stored.name, sha256: stored.sha256 },
        },
      });
      return { id, documentId: index.id, protocol: index.protocol };
    });
  }

  /** Nova versão do documento avulso vigente, com justificativa. */
  @Post('general-documents/:id/versions')
  @RequirePermission(DOCUMENT_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: DOCUMENT_MAX_BYTES + 1, files: 1 } }),
  )
  newVersion(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ id: string; documentId: string; version: number }> {
    const body = parseMultipart(generalDocumentVersionSchema, raw);
    if (!file) fieldError('arquivo', 'anexe o arquivo da nova versão');
    return this.tenantDb.run(tenant, async (tx) => {
      const prev = await this.loadCurrent(tx, tenant, id);
      const stored = await this.files.store(
        tx,
        tenant,
        {
          buffer: file.buffer,
          originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        },
        { allowed: DOCUMENT_MIME_TYPES, maxBytes: DOCUMENT_MAX_BYTES },
      );
      const { rows } = await tx
        .execute<{ id: string; version: number }>(
          sql`
          insert into contracts.general_documents (tenant_id, kind, title, description,
            document_number, process_number, document_date, valid_until, organizational_unit_id,
            file_id, supersedes_id, version_reason, created_by, updated_by)
          select tenant_id, kind, coalesce(${body.title ?? null}::text, title), description,
            case when ${body.documentNumber !== undefined}::boolean then ${body.documentNumber ?? null}::text
              else document_number end,
            process_number,
            case when ${body.documentDate !== undefined}::boolean then ${body.documentDate ?? null}::date
              else document_date end,
            case when ${body.validUntil !== undefined}::boolean then ${body.validUntil ?? null}::date
              else valid_until end,
            organizational_unit_id, ${stored.id}, id, ${body.reason}, ${tenant.userId},
            ${tenant.userId}
          from contracts.general_documents where id = ${id}
          returning id, version`,
        )
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) {
            throw new ProblemException(
              'conflict',
              'Outra pessoa acabou de incluir uma nova versão deste documento. Atualize a página.',
            );
          }
          return mapConstraint(e, {
            general_documents_period_check: {
              field: 'validUntil',
              message: 'a validade não pode ser anterior à data do documento',
            },
          });
        });
      const { rows: idx } = await tx.execute<{ id: string }>(sql`
        select id from contracts.document_index where general_document_id = ${rows[0]!.id}`);
      await this.audit.record(tx, tenant, {
        action: 'general_document.replaced',
        entityType: 'document',
        entityId: idx[0]!.id,
        before: { generalDocumentId: id, version: prev.version },
        after: {
          generalDocumentId: rows[0]!.id,
          version: rows[0]!.version,
          file: { id: stored.id, name: stored.name, sha256: stored.sha256 },
        },
        reason: body.reason,
      });
      return { id: rows[0]!.id, documentId: idx[0]!.id, version: rows[0]!.version };
    });
  }

  /** Cancela a versão vigente lançada por engano; a anterior volta a valer. */
  @Post('general-documents/:id/cancel')
  @RequirePermission(DOCUMENT_MANAGE)
  @ZodBody(documentReasonSchema)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const { reason } = parseBody(documentReasonSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.loadCurrent(tx, tenant, id);
      await tx.execute(sql`
        update contracts.general_documents
        set status = 'cancelled', status_reason = ${reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      if (doc.supersedes_id) {
        await tx.execute(sql`
          update contracts.general_documents
          set status = 'current', updated_by = ${tenant.userId}
          where id = ${doc.supersedes_id} and status = 'superseded'`);
      }
      await this.audit.record(tx, tenant, {
        action: 'general_document.cancelled',
        entityType: 'document',
        entityId: doc.index_id,
        before: { status: 'current' },
        after: { status: 'cancelled', restoredGeneralDocumentId: doc.supersedes_id },
        reason,
      });
      return { id };
    });
  }

  /** Versão vigente do avulso, visível e no alcance de escrita (trava a linha). */
  private async loadCurrent(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const { rows } = await tx.execute<{
      id: string;
      status: string;
      version: number;
      supersedes_id: string | null;
      index_id: string;
    }>(sql`
      select g.id, g.status, g.version, g.supersedes_id, i.id as index_id
      from contracts.general_documents g
      join contracts.document_index i on i.general_document_id = g.id
      where g.id = ${id} and g.deleted_at is null
      for update of g`);
    const row = rows[0];
    if (!row) throw new ProblemException('notFound', 'Documento não encontrado.');
    const doc = await this.documents.findVisible(tx, tenant, row.index_id);
    await this.documents.assertManage(tx, tenant, doc);
    if (row.status !== 'current') {
      throw new ProblemException('invalidState', 'Só a versão vigente pode ser alterada.');
    }
    return row;
  }

  /** Avulso com unidade exige escopo de escrita sobre a unidade. */
  private async assertUnitScope(
    tx: Transaction,
    tenant: TenantRequestContext,
    unitId: string | null,
  ): Promise<void> {
    const scope = await this.access.scopeFor(tx, tenant.membershipId, DOCUMENT_MANAGE);
    if (!scope) {
      throw new ProblemException('permissionDenied', undefined, { permission: DOCUMENT_MANAGE });
    }
    if (scope.unrestricted) return;
    if (unitId && scope.unitIds.includes(unitId)) return;
    if (scope.organizationIds.length) {
      if (!unitId) return;
      const { rows } = await tx.execute<{ organization_id: string }>(sql`
        select organization_id from core.organizational_units where id = ${unitId}`);
      if (rows[0] && scope.organizationIds.includes(rows[0].organization_id)) return;
    }
    throw new ProblemException(
      'permissionDenied',
      'A unidade do documento está fora do alcance do seu perfil.',
      { permission: DOCUMENT_MANAGE },
    );
  }
}
