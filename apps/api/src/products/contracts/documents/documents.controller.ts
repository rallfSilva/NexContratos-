import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type DocumentDetail,
  type DocumentGrant,
  type DocumentLink,
  type DocumentLinkTarget,
  type DocumentOverview,
  type DocumentSource,
  type DocumentSummary,
  type DocumentVersion,
  type Page,
  documentGrantInputSchema,
  documentLinkInputSchema,
  documentListQuerySchema,
  documentMetadataSchema,
  documentReasonSchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError, isUniqueViolation } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { PriceRegistrationAccess } from '../price-registrations/shared';
import {
  DOCUMENT_ARCHIVE,
  DOCUMENT_MANAGE,
  DOCUMENT_READ,
  DOCUMENT_RESTRICTED,
  DocumentAccess,
} from './document-access.service';
import {
  SUMMARY_COLUMNS,
  SUMMARY_JOINS,
  type SummaryRow,
  TODAY,
  textMatch,
  toSummary,
  tsQuery,
} from './document-query';

const SORTS: Record<string, SQL> = {
  received_on: sql`i.received_on`,
  title: sql`lower(i.title)`,
  valid_until: sql`i.valid_until`,
  protocol: sql`i.protocol`,
  document_date: sql`i.document_date`,
};

const LINK_COLUMN: Record<DocumentLinkTarget, string> = {
  contract: 'contract_id',
  supplier: 'supplier_id',
  priceRegistration: 'price_registration_id',
  change: 'contract_change_id',
  inspection: 'inspection_id',
};

/**
 * Central de gestão documental (fase 10): o índice de todos os documentos do órgão, com os dados
 * transversais. Cada documento continua no cadastro do seu módulo; aqui se consulta, classifica,
 * restringe, arquiva e vincula. Ver docs/product/DOCUMENTS.md.
 */
@ApiTags('Gestão documental')
@Controller({ version: '1' })
@RequireModule('contracts.documents')
export class DocumentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: DocumentAccess,
    private readonly contracts: ContractAccess,
    private readonly registrations: PriceRegistrationAccess,
    private readonly files: FilesService,
  ) {}

  /** Indicadores da central (documentos lógicos vigentes visíveis ao usuário). */
  @Get('documents/overview')
  @RequirePermission(DOCUMENT_READ)
  overview(@CurrentTenant() tenant: TenantRequestContext): Promise<DocumentOverview> {
    return this.tenantDb.run(tenant, async (tx) => {
      const where = await this.access.visibility(tx, tenant);
      const { rows: totals } = await tx.execute<Record<string, number>>(sql`
        select
          count(*)::int as total,
          count(*) filter (where i.lifecycle_status = 'ativo')::int as active,
          count(*) filter (where i.review_status = 'pendente')::int as pending_review,
          count(*) filter (where i.review_status = 'em_analise')::int as in_review,
          count(*) filter (where i.valid_until < ${TODAY})::int as expired,
          count(*) filter (where i.valid_until >= ${TODAY}
            and i.valid_until <= ${TODAY} + coalesce(cat.expiry_alert_days, 30))::int as expiring,
          count(*) filter (where i.lifecycle_status = 'arquivado')::int as archived
        from contracts.document_index i
        left join contracts.document_categories cat on cat.id = i.category_id
        where i.is_current and ${where}`);
      const { rows: byCategory } = await tx.execute<{
        category_id: string | null;
        name: string | null;
        count: number;
      }>(sql`
        select i.category_id, cat.name, count(*)::int as count
        from contracts.document_index i
        left join contracts.document_categories cat on cat.id = i.category_id
        where i.is_current and ${where}
        group by i.category_id, cat.name
        order by count desc, cat.name`);
      const { rows: bySource } = await tx.execute<{ source: DocumentSource; count: number }>(sql`
        select i.source, count(*)::int as count
        from contracts.document_index i
        where i.is_current and ${where}
        group by i.source order by count desc`);
      const { rows: latest } = await tx.execute<SummaryRow>(sql`
        select ${SUMMARY_COLUMNS}
        from contracts.document_index i ${SUMMARY_JOINS}
        where i.is_current and ${where}
        order by i.created_at desc, i.id desc
        limit 8`);
      const t = totals[0]!;
      return {
        total: t.total!,
        active: t.active!,
        pendingReview: t.pending_review!,
        inReview: t.in_review!,
        expired: t.expired!,
        expiring: t.expiring!,
        archived: t.archived!,
        byCategory: byCategory.map((r) => ({
          categoryId: r.category_id,
          name: r.name ?? 'Sem categoria',
          count: r.count,
        })),
        bySource: bySource.map((r) => ({ source: r.source, count: r.count })),
        latest: latest.map(toSummary),
      };
    });
  }

  /** Repositório: filtros, pesquisa textual (com trecho) e paginação. */
  @Get('documents')
  @RequirePermission(DOCUMENT_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<Page<DocumentSummary>> {
    const q = parseQuery(documentListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where = await this.access.visibility(tx, tenant);
      const filters: SQL[] = [where];
      if (!q.versions) filters.push(sql`i.is_current`);
      if (q.q) filters.push(textMatch(q.q));
      if (q.source) filters.push(sql`i.source = ${q.source}`);
      if (q.categoryId) filters.push(sql`i.category_id = ${q.categoryId}`);
      if (q.kind) filters.push(sql`i.kind = ${q.kind}`);
      if (q.supplierId) filters.push(sql`i.supplier_id = ${q.supplierId}`);
      if (q.priceRegistrationId) {
        filters.push(sql`(i.price_registration_id = ${q.priceRegistrationId} or exists (
          select 1 from contracts.document_links l
          where l.chain_id = i.chain_id and l.price_registration_id = ${q.priceRegistrationId}))`);
      }
      if (q.contractId) {
        filters.push(sql`(i.contract_id = ${q.contractId} or exists (
          select 1 from contracts.document_links l
          where l.chain_id = i.chain_id and l.contract_id = ${q.contractId}))`);
      }
      if (q.unitId) filters.push(sql`i.organizational_unit_id = ${q.unitId}`);
      if (q.reviewStatus) filters.push(sql`i.review_status = ${q.reviewStatus}`);
      if (q.lifecycle) filters.push(sql`i.lifecycle_status = ${q.lifecycle}`);
      if (q.accessLevel) filters.push(sql`i.access_level = ${q.accessLevel}`);
      if (q.tag) filters.push(sql`i.tags @> array[${q.tag}]::text[]`);
      if (q.competence) filters.push(sql`i.competence = ${`${q.competence}-01`}::date`);
      if (q.from) filters.push(sql`coalesce(i.document_date, i.received_on) >= ${q.from}::date`);
      if (q.to) filters.push(sql`coalesce(i.document_date, i.received_on) <= ${q.to}::date`);
      if (q.validity) filters.push(sql`(${validityFilter(q.validity)})`);
      const whereAll = sql.join(filters, sql` and `);
      const dir = q.dir === 'asc' ? sql`asc` : sql`desc`;
      const order = q.q
        ? sql`ts_rank(i.search_vector, ${tsQuery(q.q)}) desc, i.received_on desc`
        : sql`${SORTS[q.sort]!} ${dir} nulls last, i.id desc`;
      const snippet = q.q
        ? sql`, ts_headline('core.portuguese_unaccent',
            left(i.title || ' — ' || coalesce(i.extracted_text, i.description, ''), 20000), ${tsQuery(q.q)},
            'MaxFragments=1, MaxWords=24, MinWords=8, StartSel=«, StopSel=»') as snippet`
        : sql``;
      const { rows } = await tx.execute<SummaryRow>(sql`
        select ${SUMMARY_COLUMNS} ${snippet}
        from contracts.document_index i ${SUMMARY_JOINS}
        where ${whereAll}
        order by ${order}
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      const { rows: count } = await tx.execute<{ total: number }>(sql`
        select count(*)::int as total
        from contracts.document_index i
        left join contracts.document_categories cat on cat.id = i.category_id
        where ${whereAll}`);
      return {
        items: rows.map((r) => toSummary({ ...r, snippet: r.snippet || null })),
        total: count[0]!.total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  /** Ficha do documento: dados, versões, vínculos e (para quem gerencia acesso) concessões. */
  @Get('documents/:id')
  @RequirePermission(DOCUMENT_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DocumentDetail> {
    return this.tenantDb.run(tenant, async (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Baixa o arquivo da versão (streaming, nunca URL pública); o download fica na auditoria. */
  @Get('documents/:id/file')
  @RequirePermission(DOCUMENT_READ)
  async download(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.access.findVisible(tx, tenant, id);
      if (!doc.file_id) {
        throw new ProblemException('notFound', 'Este documento não tem arquivo anexado.');
      }
      const opened = await this.files.open(tx, doc.file_id);
      await this.audit.record(tx, tenant, {
        action: 'document.downloaded',
        entityType: 'document',
        entityId: id,
        after: { fileId: doc.file_id, name: opened.name, source: doc.source },
      });
      return opened;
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

  /**
   * Dados transversais. Categoria, competência, etiquetas e acesso valem para todas as versões do
   * documento (uma versão antiga não pode ficar menos protegida que a atual); a data de
   * recebimento é da versão. Mudar o nível de acesso exige motivo.
   */
  @Patch('documents/:id')
  @RequirePermission(DOCUMENT_MANAGE)
  @ZodBody(documentMetadataSchema)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<DocumentDetail> {
    const body = parseBody(documentMetadataSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.access.findVisible(tx, tenant, id, { forUpdate: true });
      await this.access.assertManage(tx, tenant, doc);
      const before = await this.metadataOf(tx, id);
      const accessChanges =
        (body.accessLevel !== undefined && body.accessLevel !== before.access_level) ||
        (body.accessBasis !== undefined && body.accessBasis !== before.access_basis) ||
        (body.accessUntil !== undefined && body.accessUntil !== before.access_until);
      if (accessChanges) {
        if (!body.reason || body.reason.length < 5) {
          fieldError('reason', 'informe o motivo da mudança de acesso');
        }
        // Quem não vê restritos não consegue restringir algo e depois deixar de vê-lo por engano.
        const perms = await this.access.permissions(tx, tenant);
        if (body.accessLevel && body.accessLevel !== 'interno' && !perms.has(DOCUMENT_RESTRICTED)) {
          throw new ProblemException(
            'permissionDenied',
            'Só quem consulta documentos restritos pode restringir o acesso.',
            { permission: DOCUMENT_RESTRICTED },
          );
        }
      }
      if (body.categoryId) {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.document_categories where id = ${body.categoryId} and active`);
        if (!rows[0]) fieldError('categoryId', 'categoria não encontrada ou inativa');
      }
      const level = body.accessLevel ?? before.access_level;
      const basis = body.accessBasis !== undefined ? body.accessBasis : before.access_basis;
      if (level === 'sigiloso' && (!basis || basis.length < 3)) {
        fieldError('accessBasis', 'informe a fundamentação legal do sigilo');
      }
      const sets: SQL[] = [sql`updated_by = ${tenant.userId}`];
      if (body.categoryId !== undefined) sets.push(sql`category_id = ${body.categoryId}`);
      if (body.competence !== undefined) {
        sets.push(sql`competence = ${body.competence ? `${body.competence}-01` : null}::date`);
      }
      if (body.tags !== undefined) {
        sets.push(sql`tags = ${`{${[...new Set(body.tags)].map(pgArrayItem).join(',')}}`}::text[]`);
      }
      if (body.accessLevel !== undefined) sets.push(sql`access_level = ${body.accessLevel}`);
      if (body.accessBasis !== undefined) sets.push(sql`access_basis = ${body.accessBasis}`);
      if (body.accessUntil !== undefined) sets.push(sql`access_until = ${body.accessUntil}::date`);
      await tx.execute(sql`
        update contracts.document_index set ${sql.join(sets, sql`, `)}
        where chain_id = ${doc.chain_id}`);
      if (body.receivedOn) {
        await tx.execute(sql`
          update contracts.document_index set received_on = ${body.receivedOn}::date
          where id = ${id}`);
      }
      const after = await this.metadataOf(tx, id);
      await this.audit.record(tx, tenant, {
        action: accessChanges ? 'document.access_changed' : 'document.updated',
        entityType: 'document',
        entityId: id,
        before,
        after,
        reason: body.reason ?? undefined,
      });
      return this.loadDetail(tx, tenant, id);
    });
  }

  @Post('documents/:id/archive')
  @RequirePermission(DOCUMENT_ARCHIVE)
  @ZodBody(documentReasonSchema)
  archive(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    return this.setLifecycle(tenant, id, raw, 'arquivado');
  }

  @Post('documents/:id/unarchive')
  @RequirePermission(DOCUMENT_ARCHIVE)
  @ZodBody(documentReasonSchema)
  unarchive(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    return this.setLifecycle(tenant, id, raw, 'ativo');
  }

  /** Liga o documento a outra entidade visível ao usuário, sem copiar o arquivo. */
  @Post('documents/:id/links')
  @RequirePermission(DOCUMENT_MANAGE)
  @ZodBody(documentLinkInputSchema)
  addLink(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(documentLinkInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.access.findVisible(tx, tenant, id);
      await this.access.assertManage(tx, tenant, doc);
      await this.assertLinkTarget(tx, tenant, body.target, body.targetId);
      const column = sql.identifier(LINK_COLUMN[body.target]);
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.document_links (tenant_id, chain_id, ${column}, note, created_by)
          values (${tenant.tenantId}, ${doc.chain_id}, ${body.targetId}, ${body.note ?? null},
            ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) {
            throw new ProblemException('conflict', 'O documento já está ligado a este registro.');
          }
          throw e;
        });
      await this.audit.record(tx, tenant, {
        action: 'document.linked',
        entityType: 'document',
        entityId: id,
        after: { linkId: rows[0]!.id, target: body.target, targetId: body.targetId },
      });
      return { id: rows[0]!.id };
    });
  }

  @Delete('document-links/:linkId')
  @RequirePermission(DOCUMENT_MANAGE)
  removeLink(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('linkId', ParseUUIDPipe) linkId: string,
  ): Promise<{ id: string }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ chain_id: string }>(sql`
        select chain_id from contracts.document_links where id = ${linkId}`);
      if (!rows[0]) throw new ProblemException('notFound', 'Vínculo não encontrado.');
      const doc = await this.access.findVisible(tx, tenant, rows[0].chain_id);
      await this.access.assertManage(tx, tenant, doc);
      await tx.execute(sql`delete from contracts.document_links where id = ${linkId}`);
      await this.audit.record(tx, tenant, {
        action: 'document.unlinked',
        entityType: 'document',
        entityId: doc.id,
        before: { linkId },
      });
      return { id: linkId };
    });
  }

  /** Concede acesso ao documento restrito ou sigiloso (pessoa, perfil ou unidade). */
  @Post('documents/:id/grants')
  @RequirePermission(DOCUMENT_MANAGE, DOCUMENT_RESTRICTED)
  @ZodBody(documentGrantInputSchema)
  addGrant(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(documentGrantInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.access.findVisible(tx, tenant, id);
      await this.access.assertManage(tx, tenant, doc);
      const column = {
        membership: 'membership_id',
        role: 'role_id',
        unit: 'organizational_unit_id',
      }[body.target];
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.document_access_grants
            (tenant_id, chain_id, ${sql.identifier(column)}, reason, created_by)
          values (${tenant.tenantId}, ${doc.chain_id}, ${body.targetId}, ${body.reason ?? null},
            ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) {
            throw new ProblemException('conflict', 'O acesso já foi concedido.');
          }
          if ((e as { cause?: { code?: string } }).cause?.code === '23503') {
            fieldError('targetId', 'pessoa, perfil ou unidade não encontrado');
          }
          throw e;
        });
      await this.audit.record(tx, tenant, {
        action: 'document.access_granted',
        entityType: 'document',
        entityId: id,
        after: { grantId: rows[0]!.id, target: body.target, targetId: body.targetId },
        reason: body.reason ?? undefined,
      });
      return { id: rows[0]!.id };
    });
  }

  @Delete('document-grants/:grantId')
  @RequirePermission(DOCUMENT_MANAGE, DOCUMENT_RESTRICTED)
  removeGrant(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('grantId', ParseUUIDPipe) grantId: string,
  ): Promise<{ id: string }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ chain_id: string }>(sql`
        select chain_id from contracts.document_access_grants where id = ${grantId}`);
      if (!rows[0]) throw new ProblemException('notFound', 'Concessão não encontrada.');
      const doc = await this.access.findVisible(tx, tenant, rows[0].chain_id);
      await this.access.assertManage(tx, tenant, doc);
      await tx.execute(sql`delete from contracts.document_access_grants where id = ${grantId}`);
      await this.audit.record(tx, tenant, {
        action: 'document.access_revoked',
        entityType: 'document',
        entityId: doc.id,
        before: { grantId },
      });
      return { id: grantId };
    });
  }

  /**
   * Restaura uma versão anterior de documento avulso: cria uma versão nova com o arquivo antigo
   * (nada volta no tempo nem é sobrescrito). Nos demais cadastros, a versão nova é incluída pela
   * tela do módulo.
   */
  @Post('documents/:id/restore')
  @RequirePermission(DOCUMENT_MANAGE)
  @ZodBody(documentReasonSchema)
  restore(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; version: number }> {
    const { reason } = parseBody(documentReasonSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.access.findVisible(tx, tenant, id);
      await this.access.assertManage(tx, tenant, doc);
      if (doc.source !== 'avulso') {
        throw new ProblemException(
          'invalidState',
          'A versão nova deste documento é incluída pela tela do módulo de origem.',
        );
      }
      if (doc.is_current) {
        throw new ProblemException('invalidState', 'Esta já é a versão vigente.');
      }
      const { rows: old } = await tx.execute<{
        kind: string;
        title: string;
        description: string | null;
        document_number: string | null;
        process_number: string | null;
        document_date: string | null;
        valid_until: string | null;
        organizational_unit_id: string | null;
        file_id: string;
        version: number;
      }>(sql`
        select kind, title, description, document_number, process_number,
          document_date::text as document_date, valid_until::text as valid_until,
          organizational_unit_id, file_id, version
        from contracts.general_documents where id = ${doc.general_document_id}`);
      const { rows: current } = await tx.execute<{ general_document_id: string }>(sql`
        select general_document_id from contracts.document_index
        where chain_id = ${doc.chain_id} and is_current
        for update`);
      if (!old[0] || !current[0]) {
        throw new ProblemException(
          'invalidState',
          'O documento não tem versão vigente para substituir (foi cancelado).',
        );
      }
      const o = old[0];
      const { rows } = await tx
        .execute<{ id: string; version: number }>(
          sql`
          insert into contracts.general_documents (tenant_id, kind, title, description,
            document_number, process_number, document_date, valid_until, organizational_unit_id,
            file_id, supersedes_id, version_reason, created_by, updated_by)
          values (${tenant.tenantId}, ${o.kind}, ${o.title}, ${o.description},
            ${o.document_number}, ${o.process_number}, ${o.document_date}, ${o.valid_until},
            ${o.organizational_unit_id}, ${o.file_id}, ${current[0].general_document_id},
            ${`Restauração da versão ${o.version}: ${reason}`}, ${tenant.userId}, ${tenant.userId})
          returning id, version`,
        )
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) {
            throw new ProblemException(
              'conflict',
              'Outra pessoa acabou de incluir uma nova versão deste documento. Atualize a página.',
            );
          }
          throw e;
        });
      const { rows: idx } = await tx.execute<{ id: string }>(sql`
        select id from contracts.document_index where general_document_id = ${rows[0]!.id}`);
      await this.audit.record(tx, tenant, {
        action: 'document.restored',
        entityType: 'document',
        entityId: idx[0]!.id,
        before: { restoredFrom: id, version: o.version },
        after: { version: rows[0]!.version, fileId: o.file_id },
        reason,
      });
      return { id: idx[0]!.id, version: rows[0]!.version };
    });
  }

  private setLifecycle(
    tenant: TenantRequestContext,
    id: string,
    raw: unknown,
    target: 'ativo' | 'arquivado',
  ): Promise<{ id: string; lifecycleStatus: string }> {
    const { reason } = parseBody(documentReasonSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.access.findVisible(tx, tenant, id, { forUpdate: true });
      await this.access.assertManage(tx, tenant, doc, DOCUMENT_ARCHIVE);
      const allowed = target === 'arquivado' ? ['ativo'] : ['arquivado'];
      if (!allowed.includes(doc.lifecycle_status)) {
        throw new ProblemException(
          'invalidState',
          target === 'arquivado'
            ? 'Só documento ativo pode ser arquivado.'
            : 'Só documento arquivado pode voltar a ativo.',
        );
      }
      await tx.execute(sql`
        update contracts.document_index
        set lifecycle_status = ${target}, lifecycle_reason = ${reason}, updated_by = ${tenant.userId}
        where chain_id = ${doc.chain_id}`);
      await this.audit.record(tx, tenant, {
        action: target === 'arquivado' ? 'document.archived' : 'document.unarchived',
        entityType: 'document',
        entityId: id,
        before: { lifecycleStatus: doc.lifecycle_status },
        after: { lifecycleStatus: target },
        reason,
      });
      return { id, lifecycleStatus: target };
    });
  }

  private async assertLinkTarget(
    tx: Transaction,
    tenant: TenantRequestContext,
    target: DocumentLinkTarget,
    targetId: string,
  ): Promise<void> {
    const missing = () => fieldError('targetId', 'registro não encontrado');
    switch (target) {
      case 'contract':
        await this.contracts.findVisible(tx, tenant, targetId).catch(missing);
        return;
      case 'priceRegistration':
        await this.registrations.findVisible(tx, tenant, targetId).catch(missing);
        return;
      case 'supplier': {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.suppliers where id = ${targetId} and deleted_at is null`);
        if (!rows[0]) missing();
        return;
      }
      case 'change':
      case 'inspection': {
        const table = target === 'change' ? 'contract_changes' : 'inspections';
        const { rows } = await tx.execute<{ contract_id: string }>(sql`
          select contract_id from contracts.${sql.identifier(table)} where id = ${targetId}`);
        if (!rows[0]) missing();
        await this.contracts.findVisible(tx, tenant, rows[0]!.contract_id).catch(missing);
        return;
      }
    }
  }

  private async metadataOf(tx: Transaction, id: string) {
    const { rows } = await tx.execute<{
      category_id: string | null;
      competence: string | null;
      received_on: string | null;
      tags: string[];
      access_level: string;
      access_basis: string | null;
      access_until: string | null;
    }>(sql`
      select category_id, to_char(competence, 'YYYY-MM') as competence,
        received_on::text as received_on, tags, access_level, access_basis,
        access_until::text as access_until
      from contracts.document_index where id = ${id}`);
    return rows[0]!;
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<DocumentDetail> {
    const doc = await this.access.findVisible(tx, tenant, id);
    const where = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<
      SummaryRow & {
        description: string | null;
        access_basis: string | null;
        access_until: string | null;
        lifecycle_reason: string | null;
        reviewer_id: string | null;
        reviewer_name: string | null;
        has_text: boolean;
        created_at: Date;
        created_by_name: string | null;
      }
    >(sql`
      select ${SUMMARY_COLUMNS}, i.description, i.access_basis, i.access_until::text as access_until,
        i.lifecycle_reason, i.reviewer_membership_id as reviewer_id, ru.full_name as reviewer_name,
        coalesce(length(i.extracted_text), 0) > 0 as has_text, i.created_at,
        cu.full_name as created_by_name
      from contracts.document_index i ${SUMMARY_JOINS}
      left join core.memberships rm on rm.id = i.reviewer_membership_id
      left join core.users ru on ru.id = rm.user_id
      left join core.users cu on cu.id = i.created_by
      where i.id = ${id}`);
    const r = rows[0]!;
    const { rows: versions } = await tx.execute<{
      id: string;
      version: number;
      origin_status: DocumentVersion['originStatus'];
      title: string;
      document_number: string | null;
      document_date: string | null;
      valid_until: string | null;
      file_id: string | null;
      file_name: string | null;
      mime_type: string | null;
      size_bytes: string | null;
      sha256: string | null;
      file_status: string | null;
      created_at: Date;
      created_by: string | null;
    }>(sql`
      select i.id, i.version, i.origin_status, i.title, i.document_number,
        i.document_date::text as document_date, i.valid_until::text as valid_until, i.file_id,
        f.original_name as file_name, f.mime_type, f.size_bytes, f.sha256, f.status as file_status,
        i.created_at, cu.full_name as created_by
      from contracts.document_index i
      left join core.files f on f.tenant_id = i.tenant_id and f.id = i.file_id
      left join core.users cu on cu.id = i.created_by
      where i.chain_id = ${doc.chain_id} and ${where}
      order by i.version desc, i.created_at desc`);
    const { rows: links } = await tx.execute<{
      id: string;
      contract_id: string | null;
      supplier_id: string | null;
      price_registration_id: string | null;
      contract_change_id: string | null;
      inspection_id: string | null;
      label: string | null;
      href_id: string | null;
      note: string | null;
      created_at: Date;
    }>(sql`
      select l.id, l.contract_id, l.supplier_id, l.price_registration_id, l.contract_change_id,
        l.inspection_id, l.note, l.created_at,
        coalesce(c.number, s.name, pr.number || '/' || pr.year, 'Alteração ' || ch.number || '/' || ch.year, 'Inspeção ' || ins.number || '/' || ins.year) as label,
        coalesce(l.contract_id, l.supplier_id, l.price_registration_id, ch.contract_id, ins.contract_id) as href_id
      from contracts.document_links l
      left join contracts.contracts c on c.id = l.contract_id
      left join contracts.suppliers s on s.id = l.supplier_id
      left join contracts.price_registrations pr on pr.id = l.price_registration_id
      left join contracts.contract_changes ch on ch.id = l.contract_change_id
      left join contracts.inspections ins on ins.id = l.inspection_id
      where l.chain_id = ${doc.chain_id}
      order by l.created_at`);
    const perms = await this.access.permissions(tx, tenant);
    const canManage =
      perms.has(DOCUMENT_MANAGE) &&
      (await this.access.assertManage(tx, tenant, doc).then(
        () => true,
        () => false,
      ));
    let grants: DocumentGrant[] | null = null;
    if (canManage && perms.has(DOCUMENT_RESTRICTED)) {
      const { rows: g } = await tx.execute<{
        id: string;
        membership_id: string | null;
        role_id: string | null;
        organizational_unit_id: string | null;
        label: string | null;
        reason: string | null;
        created_at: Date;
      }>(sql`
        select g.id, g.membership_id, g.role_id, g.organizational_unit_id, g.reason, g.created_at,
          coalesce(us.full_name, ro.name, un.name) as label
        from contracts.document_access_grants g
        left join core.memberships m on m.id = g.membership_id
        left join core.users us on us.id = m.user_id
        left join core.roles ro on ro.id = g.role_id
        left join core.organizational_units un on un.id = g.organizational_unit_id
        where g.chain_id = ${doc.chain_id}
        order by g.created_at`);
      grants = g.map((x) => ({
        id: x.id,
        target: x.membership_id ? 'membership' : x.role_id ? 'role' : 'unit',
        targetId: (x.membership_id ?? x.role_id ?? x.organizational_unit_id)!,
        label: x.label ?? '',
        reason: x.reason,
        createdAt: new Date(x.created_at).toISOString(),
      }));
    }
    const current = versions.find((v) => v.id === id);
    const summary = toSummary(r);
    return {
      ...summary,
      description: r.description,
      accessBasis: r.access_basis,
      accessUntil: r.access_until,
      lifecycleReason: r.lifecycle_reason,
      reviewer: r.reviewer_id ? { id: r.reviewer_id, name: r.reviewer_name ?? '' } : null,
      file: current?.file_id ? fileInfo(current) : null,
      versions: versions.map((v) => ({
        id: v.id,
        version: v.version,
        originStatus: v.origin_status,
        title: v.title,
        documentNumber: v.document_number,
        documentDate: v.document_date,
        validUntil: v.valid_until,
        file: v.file_id ? fileInfo(v) : null,
        createdAt: new Date(v.created_at).toISOString(),
        createdBy: v.created_by,
      })),
      links: links.map((l): DocumentLink => {
        const target: DocumentLinkTarget = l.contract_id
          ? 'contract'
          : l.supplier_id
            ? 'supplier'
            : l.price_registration_id
              ? 'priceRegistration'
              : l.contract_change_id
                ? 'change'
                : 'inspection';
        const targetId = (l.contract_id ??
          l.supplier_id ??
          l.price_registration_id ??
          l.contract_change_id ??
          l.inspection_id)!;
        const href =
          target === 'supplier'
            ? `/fornecedores/${targetId}`
            : target === 'priceRegistration'
              ? `/atas/${targetId}`
              : `/contratos/${l.href_id}`;
        return {
          id: l.id,
          target,
          targetId,
          label: l.label ?? '',
          href,
          note: l.note,
          createdAt: new Date(l.created_at).toISOString(),
        };
      }),
      grants,
      hasExtractedText: r.has_text,
      createdAt: new Date(r.created_at).toISOString(),
      createdBy: r.created_by_name,
      can: {
        manage: canManage,
        archive: perms.has(DOCUMENT_ARCHIVE) && canManage,
        newVersion: canManage && doc.source === 'avulso' && doc.is_current,
        restore:
          canManage &&
          doc.source === 'avulso' &&
          !doc.is_current &&
          versions.some((v) => v.origin_status === 'current'),
      },
    };
  }
}

function fileInfo(v: {
  file_id: string | null;
  file_name: string | null;
  mime_type: string | null;
  size_bytes: string | null;
  sha256: string | null;
  file_status: string | null;
}) {
  return {
    id: v.file_id!,
    name: v.file_name ?? '',
    mimeType: v.mime_type ?? '',
    sizeBytes: Number(v.size_bytes ?? 0),
    sha256: v.sha256,
    status: v.file_status ?? 'stored',
  };
}

/** Item de array literal do PostgreSQL entre aspas (a etiqueta já foi validada pelo schema). */
const pgArrayItem = (v: string) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`;

function validityFilter(v: string): SQL {
  switch (v) {
    case 'sem_validade':
      return sql`i.valid_until is null`;
    case 'vencido':
      return sql`i.valid_until < ${TODAY}`;
    case 'a_vencer':
      return sql`i.valid_until >= ${TODAY}
        and i.valid_until <= ${TODAY} + coalesce(cat.expiry_alert_days, 30)`;
    default:
      return sql`i.valid_until > ${TODAY} + coalesce(cat.expiry_alert_days, 30)`;
  }
}
