import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type DocumentExtractedField,
  type DocumentProcessing,
  type DocumentProcessingRun,
  documentFieldReviewSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { DOCUMENT_MANAGE, DOCUMENT_READ, DocumentAccess } from './document-access.service';
import { maskCpf } from './document-query';

export const DOCUMENT_PROCESS = 'contracts:document:process';

/** Pedidos em lote por chamada (o restante fica para a próxima). */
const PENDING_BATCH = 500;
const PREVIEW_CHARS = 2_000;

interface RunRow extends Record<string, unknown> {
  id: string;
  status: DocumentProcessingRun['status'];
  trigger: DocumentProcessingRun['trigger'];
  method: DocumentProcessingRun['method'];
  pages: number | null;
  chars: number | null;
  warnings: string[];
  error: string | null;
  integrity_ok: boolean | null;
  attempts: number;
  created_at: string;
  finished_at: string | null;
}

const toRun = (r: RunRow): DocumentProcessingRun => ({
  id: r.id,
  status: r.status,
  trigger: r.trigger,
  method: r.method,
  pages: r.pages,
  chars: r.chars,
  warnings: r.warnings,
  error: r.error,
  integrityOk: r.integrity_ok,
  attempts: r.attempts,
  createdAt: new Date(r.created_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
});

/**
 * Processamento dos arquivos do índice (fase 10, entrega 3): situação, novo pedido, pedidos em
 * lote para o acervo anterior e conferência dos campos achados por regra. A extração roda no
 * worker; aqui nada é extraído.
 */
@ApiTags('documentos')
@Controller({ version: '1' })
@RequireModule('contracts.documents')
export class DocumentProcessingController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: DocumentAccess,
  ) {}

  @Get('documents/:id/processing')
  @RequirePermission(DOCUMENT_READ)
  processing(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DocumentProcessing> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, id);
      return this.load(tx, tenant, id);
    });
  }

  /** Pede (de novo) o processamento do arquivo. Um pedido em aberto por documento. */
  @Post('documents/:id/process')
  @RequirePermission(DOCUMENT_PROCESS)
  request(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DocumentProcessing> {
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.access.findVisible(tx, tenant, id);
      await this.access.assertManage(tx, tenant, doc, DOCUMENT_PROCESS);
      if (!doc.file_id) {
        throw new ProblemException('invalidState', 'Este documento não tem arquivo anexado.');
      }
      const { rows } = await tx.execute<{ id: string }>(sql`
        select contracts.request_document_processing(${id}, 'manual', ${tenant.userId}) as id`);
      await this.audit.record(tx, tenant, {
        action: 'document.processing_requested',
        entityType: 'document',
        entityId: id,
        after: { runId: rows[0]!.id },
      });
      return this.load(tx, tenant, id);
    });
  }

  /**
   * Pede o processamento das versões vigentes visíveis que nunca foram processadas (acervo
   * anterior à fase 10), até 500 por chamada.
   */
  @Post('documents/process-pending')
  @RequirePermission(DOCUMENT_PROCESS)
  pending(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ queued: number; remaining: number }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.access.permissions(tx, tenant);
      if (!scope.has(DOCUMENT_PROCESS)) {
        throw new ProblemException('permissionDenied', undefined, { permission: DOCUMENT_PROCESS });
      }
      const where = await this.access.visibility(tx, tenant);
      // nunca processado, ou PDF processado antes da divisão por página (fase 12), sem pedido aberto
      const never = sql`i.is_current and i.file_id is not null and ${where}
        and (not exists (select 1 from contracts.document_processing_runs r where r.document_id = i.id)
          or (i.extracted_text is not null and i.page_offsets is null
            and exists (select 1 from core.files f
              where f.id = i.file_id and f.mime_type = 'application/pdf')
            and not exists (select 1 from contracts.document_processing_runs r
              where r.document_id = i.id and r.status in ('aguardando', 'processando'))))`;
      const { rows } = await tx.execute<{ queued: number }>(sql`
        with picked as (
          select i.id from contracts.document_index i where ${never}
          order by i.created_at limit ${PENDING_BATCH})
        select count(contracts.request_document_processing(p.id, 'manual', ${tenant.userId}))::int
          as queued
        from picked p`);
      const { rows: left } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from contracts.document_index i where ${never}`);
      const queued = rows[0]!.queued;
      if (queued > 0) {
        await this.audit.record(tx, tenant, {
          action: 'document.processing_requested_batch',
          entityType: 'document',
          after: { queued },
        });
      }
      return { queued, remaining: left[0]!.n };
    });
  }

  /**
   * Confirma, corrige ou descarta um campo achado por regra. O valor achado nunca muda: a correção
   * fica ao lado, com quem e quando.
   */
  @Patch('document-fields/:fieldId')
  @RequirePermission(DOCUMENT_MANAGE)
  @ZodBody(documentFieldReviewSchema)
  review(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('fieldId', ParseUUIDPipe) fieldId: string,
    @Body() raw: unknown,
  ): Promise<DocumentExtractedField> {
    const body = parseBody(documentFieldReviewSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        document_id: string;
        status: string;
        corrected_value: string | null;
        value: string;
        field_type: string;
      }>(sql`
        select document_id, status, corrected_value, value, field_type
        from contracts.document_extracted_fields where id = ${fieldId} for update`);
      const field = rows[0];
      if (!field) throw new ProblemException('notFound', 'Campo não encontrado.');
      const doc = await this.access.findVisible(tx, tenant, field.document_id);
      await this.access.assertManage(tx, tenant, doc);
      const status =
        body.action === 'confirmar'
          ? 'confirmado'
          : body.action === 'corrigir'
            ? 'corrigido'
            : 'descartado';
      const corrected = body.action === 'corrigir' ? body.value : null;
      await tx.execute(sql`
        update contracts.document_extracted_fields
        set status = ${status}, corrected_value = ${corrected}, reviewed_by = ${tenant.userId},
          reviewed_at = now()
        where id = ${fieldId}`);
      await this.audit.record(tx, tenant, {
        action: `document_field.${status}`,
        entityType: 'document',
        entityId: field.document_id,
        before: { fieldId, status: field.status, correctedValue: field.corrected_value },
        after: {
          fieldId,
          fieldType: field.field_type,
          foundValue: field.value,
          status,
          correctedValue: corrected,
        },
        reason: body.action === 'descartar' ? (body.reason ?? undefined) : undefined,
      });
      const all = await this.fields(tx, tenant, field.document_id);
      return all.find((f) => f.id === fieldId)!;
    });
  }

  private async load(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<DocumentProcessing> {
    const { rows: runs } = await tx.execute<RunRow>(sql`
      select id, status, trigger, method, pages, chars, warnings, error, integrity_ok, attempts,
        created_at, finished_at
      from contracts.document_processing_runs where document_id = ${id}
      order by created_at desc, id desc limit 20`);
    const { rows: text } = await tx.execute<{ preview: string | null; chars: number }>(sql`
      select left(extracted_text, ${PREVIEW_CHARS}) as preview,
        coalesce(length(extracted_text), 0)::int as chars
      from contracts.document_index where id = ${id}`);
    return {
      current: runs[0] ? toRun(runs[0]) : null,
      history: runs.map(toRun),
      fields: await this.fields(tx, tenant, id),
      textPreview: text[0]?.preview ? maskCpf(text[0].preview) : null,
      textChars: text[0]?.chars ?? 0,
    };
  }

  /** Campos do último pedido concluído. CPF aparece mascarado para quem só consulta. */
  private async fields(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<DocumentExtractedField[]> {
    const perms = await this.access.permissions(tx, tenant);
    const showCpf = perms.has(DOCUMENT_MANAGE);
    const { rows } = await tx.execute<{
      id: string;
      field_type: DocumentExtractedField['fieldType'];
      raw_value: string;
      value: string;
      occurrences: number;
      status: DocumentExtractedField['status'];
      corrected_value: string | null;
      reviewed_by: string | null;
      reviewer_name: string | null;
      reviewed_at: string | null;
      method: DocumentExtractedField['method'];
      label: string | null;
      excerpt: string | null;
      page: number | null;
      confidence: DocumentExtractedField['confidence'];
    }>(sql`
      select f.id, f.field_type, f.raw_value, f.value, f.occurrences, f.status, f.corrected_value,
        f.reviewed_by, u.full_name as reviewer_name, f.reviewed_at, f.method, f.label, f.excerpt,
        f.page, f.confidence
      from contracts.document_extracted_fields f
      left join core.users u on u.id = f.reviewed_by
      where f.document_id = ${id} and (
        f.run_id = (
          select r.id from contracts.document_processing_runs r
          where r.document_id = ${id} and r.status in ('concluido', 'concluido_ressalvas')
          order by r.created_at desc, r.id desc limit 1)
        -- sugestões da IA: a última análise e as já revisadas de análises anteriores
        or (f.method = 'ia' and (f.status <> 'automatico' or f.analysis_id = (
          select a.id from contracts.ai_analyses a
          where a.entity_type = 'documento' and a.entity_id = ${id} and a.kind = 'extracao'
            and a.status = 'concluida'
          order by a.created_at desc limit 1))))
      order by f.method desc, f.field_type, f.id`);
    const hide = (type: string, v: string) =>
      type === 'cpf' && !showCpf ? `***.***.***-${v.replace(/\D/g, '').slice(-2)}` : v;
    return rows.map((r) => ({
      id: r.id,
      fieldType: r.field_type,
      rawValue: hide(r.field_type, r.raw_value),
      value: hide(r.field_type, r.value),
      occurrences: r.occurrences,
      status: r.status,
      correctedValue: r.corrected_value ? hide(r.field_type, r.corrected_value) : null,
      reviewedBy: r.reviewed_by ? { id: r.reviewed_by, name: r.reviewer_name ?? '' } : null,
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
      method: r.method,
      label: r.label,
      excerpt: r.excerpt ? (showCpf ? r.excerpt : maskCpf(r.excerpt)) : null,
      page: r.page,
      confidence: r.confidence,
    }));
  }
}
