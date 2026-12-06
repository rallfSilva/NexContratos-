/// <reference types="multer" />
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  CERTIFICATE_KINDS,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  type SupplierBankAccount,
  type SupplierHistoryItem,
  supplierBankAccountInputSchema,
  supplierContactInputSchema,
  supplierContactUpdateSchema,
  supplierDocumentInputSchema,
  supplierRemoveSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import { z } from 'zod';
import { FieldCrypto } from '../../common/crypto/field-crypto.service';
import { ZodBody } from '../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../common/policy/access-policy.decorators';
import { fieldError, mapConstraint } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { AuditService } from '../../core/audit/audit.service';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { FilesService } from '../../core/files/files.service';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';
import { ContractAccess } from './contract-access.service';
import { SupplierRegistryService } from './supplier-registry.service';

const revealQuery = z.object({ revelar: z.enum(['true', 'false']).default('false') });

/** Corpo multipart do documento: os metadados vêm em JSON no campo `dados`. */
const documentMultipart = z.object({ dados: z.string().max(5000) });

const CONTACT_FIELDS: Record<string, string> = {
  kind: 'kind',
  name: 'name',
  jobTitle: 'job_title',
  email: 'email',
  phone: 'phone',
  notes: 'notes',
};

/**
 * Cadastro completo do fornecedor: contatos e representantes, dados bancários (cifrados; inteiros
 * só para o financeiro) e documentos e certidões com arquivo, validade e situação.
 */
@ApiTags('Fornecedores')
@Controller({ version: '1' })
@RequireModule('contracts.registry')
export class SupplierRegistryController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly registry: SupplierRegistryService,
    private readonly files: FilesService,
    private readonly crypto: FieldCrypto,
    private readonly contractAccess: ContractAccess,
  ) {}

  // ------------------------------------------------------------------ contatos
  @Post('suppliers/:id/contacts')
  @RequirePermission('contracts:supplier:update')
  @ZodBody(supplierContactInputSchema)
  addContact(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) supplierId: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(supplierContactInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.registry.assertSupplier(tx, supplierId);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.supplier_contacts
          (tenant_id, supplier_id, kind, name, job_title, email, phone, notes, created_by, updated_by)
        values (${tenant.tenantId}, ${supplierId}, ${body.kind}, ${body.name},
          ${body.jobTitle ?? null}, ${body.email ?? null}, ${body.phone ?? null},
          ${body.notes ?? null}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'supplier_contact.created',
        entityType: 'supplier_contact',
        entityId: id,
        after: { supplierId, ...body },
      });
      return { id };
    });
  }

  @Patch('supplier-contacts/:id')
  @RequirePermission('contracts:supplier:update')
  @ZodBody(supplierContactUpdateSchema)
  updateContact(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(supplierContactUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadChild(tx, 'supplier_contacts', id);
      const changes = Object.entries(body).filter(
        ([k, v]) => v !== undefined && CONTACT_FIELDS[k] && before[CONTACT_FIELDS[k]!] !== v,
      );
      if (changes.length === 0) return { id };
      const sets = sql.join(
        changes.map(([k, v]) => sql`${sql.identifier(CONTACT_FIELDS[k]!)} = ${v as string | null}`),
        sql`, `,
      );
      await tx.execute(sql`update contracts.supplier_contacts set ${sets},
        updated_by = ${tenant.userId} where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'supplier_contact.updated',
        entityType: 'supplier_contact',
        entityId: id,
        before: {
          supplierId: before.supplier_id,
          ...Object.fromEntries(changes.map(([k]) => [k, before[CONTACT_FIELDS[k]!]])),
        },
        after: { supplierId: before.supplier_id, ...Object.fromEntries(changes) },
      });
      return { id };
    });
  }

  @Post('supplier-contacts/:id/remove')
  @RequirePermission('contracts:supplier:update')
  @ZodBody(supplierRemoveSchema)
  removeContact(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(supplierRemoveSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadChild(tx, 'supplier_contacts', id);
      await this.softDelete(tx, tenant, 'supplier_contacts', id);
      await this.audit.record(tx, tenant, {
        action: 'supplier_contact.removed',
        entityType: 'supplier_contact',
        entityId: id,
        before: { supplierId: before.supplier_id, name: before.name, kind: before.kind },
        reason,
      });
      return { id };
    });
  }

  // ---------------------------------------------------------- dados bancários
  /** Contas do fornecedor. `?revelar=true` mostra os números inteiros e fica na auditoria. */
  @Get('suppliers/:id/bank-accounts')
  @RequirePermission('contracts:supplier:read')
  bankAccounts(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) supplierId: string,
    @Query() raw: unknown,
  ): Promise<{ items: SupplierBankAccount[] }> {
    const reveal = parseQuery(revealQuery, raw).revelar === 'true';
    return this.tenantDb.run(tenant, async (tx) => {
      await this.registry.assertSupplier(tx, supplierId);
      if (reveal) {
        const perms = await this.contractAccess.permissions(tx, tenant);
        if (!perms.has('contracts:supplier_bank:read')) {
          throw new ProblemException(
            'permissionDenied',
            'Dados bancários completos são restritos ao financeiro.',
          );
        }
        await this.audit.record(tx, tenant, {
          action: 'supplier_bank_account.revealed',
          entityType: 'supplier',
          entityId: supplierId,
        });
      }
      return { items: await this.registry.bankAccounts(tx, supplierId, reveal) };
    });
  }

  @Post('suppliers/:id/bank-accounts')
  @RequirePermission('contracts:supplier_bank:manage')
  @ZodBody(supplierBankAccountInputSchema)
  addBankAccount(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) supplierId: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(supplierBankAccountInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.registry.assertSupplier(tx, supplierId, true);
      const { rows: existing } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from contracts.supplier_bank_accounts
        where supplier_id = ${supplierId} and deleted_at is null`);
      const primary = body.isPrimary || existing[0]!.n === 0;
      if (primary) await this.clearPrimary(tx, tenant, supplierId);
      const last4 = body.account.replace(/[^0-9A-Za-z]/g, '').slice(-4);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.supplier_bank_accounts (tenant_id, supplier_id, bank_code, bank_name,
          account_type, branch_encrypted, account_encrypted, account_last4, pix_key_encrypted,
          is_primary, created_by, updated_by)
        values (${tenant.tenantId}, ${supplierId}, ${body.bankCode}, ${body.bankName ?? null},
          ${body.accountType}, ${this.crypto.encrypt(body.branch)}, ${this.crypto.encrypt(body.account)},
          ${last4}, ${body.pixKey ? this.crypto.encrypt(body.pixKey) : null}, ${primary},
          ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      // Na trilha só vão banco, tipo e os 4 últimos dígitos.
      await this.audit.record(tx, tenant, {
        action: 'supplier_bank_account.created',
        entityType: 'supplier_bank_account',
        entityId: id,
        after: {
          supplierId,
          bankCode: body.bankCode,
          accountType: body.accountType,
          accountLast4: last4,
          pixKey: Boolean(body.pixKey),
          isPrimary: primary,
        },
        reason: body.reason,
      });
      return { id };
    });
  }

  @Post('supplier-bank-accounts/:id/primary')
  @RequirePermission('contracts:supplier_bank:manage')
  @ZodBody(supplierRemoveSchema)
  setPrimary(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(supplierRemoveSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const acc = await this.loadChild(tx, 'supplier_bank_accounts', id);
      if (acc.is_primary)
        throw new ProblemException('invalidState', 'Esta já é a conta principal.');
      await this.clearPrimary(tx, tenant, acc.supplier_id as string);
      await tx.execute(sql`update contracts.supplier_bank_accounts set is_primary = true,
        updated_by = ${tenant.userId} where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'supplier_bank_account.primary_set',
        entityType: 'supplier_bank_account',
        entityId: id,
        after: { supplierId: acc.supplier_id, accountLast4: acc.account_last4 },
        reason,
      });
      return { id };
    });
  }

  @Post('supplier-bank-accounts/:id/remove')
  @RequirePermission('contracts:supplier_bank:manage')
  @ZodBody(supplierRemoveSchema)
  removeBankAccount(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(supplierRemoveSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const acc = await this.loadChild(tx, 'supplier_bank_accounts', id);
      await this.softDelete(tx, tenant, 'supplier_bank_accounts', id, sql`, is_primary = false`);
      await this.audit.record(tx, tenant, {
        action: 'supplier_bank_account.removed',
        entityType: 'supplier_bank_account',
        entityId: id,
        before: {
          supplierId: acc.supplier_id,
          bankCode: acc.bank_code,
          accountLast4: acc.account_last4,
        },
        reason,
      });
      return { id };
    });
  }

  // ------------------------------------------------------ documentos e certidões
  @Get('suppliers/:id/documents')
  @RequirePermission('contracts:supplier:read')
  documents(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) supplierId: string,
  ) {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.registry.assertSupplier(tx, supplierId);
      return { items: await this.registry.documents(tx, supplierId, { includeSuperseded: true }) };
    });
  }

  /**
   * Inclui documento (multipart: `dados` com os metadados em JSON e `arquivo` opcional, PDF, PNG
   * ou JPEG de até 10 MB). Uma certidão nova substitui a anterior do mesmo tipo.
   */
  @Post('suppliers/:id/documents')
  @RequirePermission('contracts:supplier_document:manage')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: DOCUMENT_MAX_BYTES + 1, files: 1 } }),
  )
  addDocument(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) supplierId: string,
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
    const body = parseBody(supplierDocumentInputSchema, parsed);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.registry.assertSupplier(tx, supplierId, true);
      const stored = file
        ? await this.files.store(
            tx,
            tenant,
            {
              buffer: file.buffer,
              originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
            },
            { allowed: DOCUMENT_MIME_TYPES, maxBytes: DOCUMENT_MAX_BYTES },
          )
        : null;
      let superseded: string[] = [];
      // Cadeia de versões (fase 10): a certidão nova aponta a última do mesmo tipo.
      let previous: { id: string; version: number } | undefined;
      if (CERTIFICATE_KINDS.includes(body.kind)) {
        const { rows } = await tx.execute<{ id: string }>(sql`
          update contracts.supplier_documents set status = 'superseded', updated_by = ${tenant.userId}
          where supplier_id = ${supplierId} and kind = ${body.kind} and status = 'current'
            and deleted_at is null
          returning id`);
        superseded = rows.map((r) => r.id);
        const last = await tx.execute<{ id: string; version: number }>(sql`
          select d.id, d.version from contracts.supplier_documents d
          where d.supplier_id = ${supplierId} and d.kind = ${body.kind}
            and not exists (
              select 1 from contracts.supplier_documents n where n.supersedes_id = d.id)
          order by d.created_at desc, d.id desc
          limit 1`);
        previous = last.rows[0];
      }
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.supplier_documents (tenant_id, supplier_id, kind, description, number,
            issuer, issued_on, valid_until, file_id, notes, version, supersedes_id, created_by,
            updated_by)
          values (${tenant.tenantId}, ${supplierId}, ${body.kind}, ${body.description ?? null},
            ${body.number ?? null}, ${body.issuer ?? null}, ${body.issuedOn ?? null},
            ${body.validUntil ?? null}, ${stored?.id ?? null}, ${body.notes ?? null},
            ${(previous?.version ?? 0) + 1}, ${previous?.id ?? null}, ${tenant.userId},
            ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) =>
          mapConstraint(e, {
            supplier_documents_period_check: {
              field: 'validUntil',
              message: 'a validade não pode ser anterior à emissão',
            },
          }),
        );
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'supplier_document.created',
        entityType: 'supplier_document',
        entityId: id,
        after: {
          supplierId,
          ...body,
          file: stored ? { id: stored.id, name: stored.name, sha256: stored.sha256 } : null,
          superseded,
        },
      });
      return { id, fileId: stored?.id ?? null };
    });
  }

  @Patch('supplier-documents/:id')
  @RequirePermission('contracts:supplier_document:manage')
  @ZodBody(supplierDocumentInputSchema)
  updateDocument(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(supplierDocumentInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadChild(tx, 'supplier_documents', id);
      if (before.kind !== body.kind)
        fieldError('kind', 'o tipo do documento não muda; inclua outro');
      await tx.execute(sql`update contracts.supplier_documents set
        description = ${body.description ?? null}, number = ${body.number ?? null},
        issuer = ${body.issuer ?? null}, issued_on = ${body.issuedOn ?? null},
        valid_until = ${body.validUntil ?? null}, notes = ${body.notes ?? null},
        updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'supplier_document.updated',
        entityType: 'supplier_document',
        entityId: id,
        before: {
          supplierId: before.supplier_id,
          number: before.number,
          issuedOn: before.issued_on,
          validUntil: before.valid_until,
        },
        after: { supplierId: before.supplier_id, ...body },
      });
      return { id };
    });
  }

  @Post('supplier-documents/:id/remove')
  @RequirePermission('contracts:supplier_document:manage')
  @ZodBody(supplierRemoveSchema)
  removeDocument(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(supplierRemoveSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.loadChild(tx, 'supplier_documents', id);
      await this.softDelete(tx, tenant, 'supplier_documents', id);
      await this.audit.record(tx, tenant, {
        action: 'supplier_document.removed',
        entityType: 'supplier_document',
        entityId: id,
        before: { supplierId: doc.supplier_id, kind: doc.kind, number: doc.number },
        reason,
      });
      return { id };
    });
  }

  /** Baixa o arquivo do documento (streaming do armazenamento, nunca URL pública). */
  @Get('supplier-documents/:id/file')
  @RequirePermission('contracts:supplier:read')
  async downloadDocument(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const doc = await this.loadChild(tx, 'supplier_documents', id);
      if (!doc.file_id)
        throw new ProblemException('notFound', 'O documento não tem arquivo anexado.');
      return this.files.open(tx, doc.file_id as string);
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

  // ------------------------------------------------------------------ histórico
  /** Alterações do fornecedor e dos seus contatos, contas e documentos (trilha de auditoria). */
  @Get('suppliers/:id/history')
  @RequirePermission('contracts:supplier:read')
  history(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) supplierId: string,
  ): Promise<{ items: SupplierHistoryItem[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.registry.assertSupplier(tx, supplierId);
      const { rows } = await tx.execute<{
        sequence: string;
        occurred_at: Date;
        actor: string | null;
        action: string;
        entity_type: string;
        before_data: unknown;
        after_data: unknown;
        reason: string | null;
      }>(sql`
        select a.sequence, a.occurred_at, u.full_name as actor, a.action, a.entity_type,
          a.before_data, a.after_data, a.reason
        from core.audit_logs a left join core.users u on u.id = a.actor_user_id
        where (a.entity_type = 'supplier' and a.entity_id = ${supplierId})
           or (a.entity_type like 'supplier\\_%' and (a.after_data ->> 'supplierId' = ${supplierId}::text
               or a.before_data ->> 'supplierId' = ${supplierId}::text))
        order by a.sequence desc limit 200`);
      return {
        items: rows.map((r) => ({
          sequence: Number(r.sequence),
          occurredAt: new Date(r.occurred_at).toISOString(),
          actor: r.actor,
          action: r.action,
          entityType: r.entity_type,
          before: r.before_data,
          after: r.after_data,
          reason: r.reason,
        })),
      };
    });
  }

  // ------------------------------------------------------------------- apoio
  private async loadChild(
    tx: Transaction,
    table: 'supplier_contacts' | 'supplier_bank_accounts' | 'supplier_documents',
    id: string,
  ): Promise<Record<string, unknown> & { supplier_id: string }> {
    const { rows } = await tx.execute<Record<string, unknown> & { supplier_id: string }>(sql`
      select t.* from ${sql.identifier('contracts')}.${sql.identifier(table)} t
      join contracts.suppliers sp on sp.tenant_id = t.tenant_id and sp.id = t.supplier_id
      where t.id = ${id} and t.deleted_at is null and sp.deleted_at is null
      for update of t`);
    if (!rows[0]) throw new ProblemException('notFound', 'Registro não encontrado.');
    return rows[0];
  }

  private async softDelete(
    tx: Transaction,
    tenant: TenantRequestContext,
    table: 'supplier_contacts' | 'supplier_bank_accounts' | 'supplier_documents',
    id: string,
    extra = sql``,
  ) {
    await tx.execute(sql`update ${sql.identifier('contracts')}.${sql.identifier(table)}
      set deleted_at = now(), updated_by = ${tenant.userId} ${extra} where id = ${id}`);
  }

  private async clearPrimary(tx: Transaction, tenant: TenantRequestContext, supplierId: string) {
    await tx.execute(sql`update contracts.supplier_bank_accounts set is_primary = false,
      updated_by = ${tenant.userId}
      where supplier_id = ${supplierId} and is_primary and deleted_at is null`);
  }
}
