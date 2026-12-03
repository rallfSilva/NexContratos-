/// <reference types="multer" />
import {
  Body,
  Controller,
  Delete,
  Get,
  Put,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { sql } from '@nexmind/database';
import type { Response } from 'express';
import { z } from 'zod';
import { AnyMember, RequirePermission } from '../../common/policy/access-policy.decorators';
import { fieldError } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody } from '../../common/validation/zod';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { MIME } from '../files/file-type';
import { FilesService } from '../files/files.service';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

/** Configuração que guarda o brasão ou logotipo do órgão (cabeçalho dos documentos). */
export const COAT_OF_ARMS_SETTING = 'identidade.brasao';
const MAX_BYTES = 1024 * 1024;
const reasonBody = z.object({
  reason: z.string().trim().min(10, 'informe o motivo (mínimo de 10 caracteres)').max(500),
});

/**
 * Brasão ou logotipo do órgão (PNG ou JPEG de até 1 MB), usado no cabeçalho dos relatórios e
 * documentos gerados. A troca exige motivo e fica na auditoria; o arquivo anterior é mantido.
 */
@ApiTags('Órgão')
@Controller({ path: 'organization/coat-of-arms', version: '1' })
export class CoatOfArmsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  /** Qualquer pessoa do órgão vê o brasão (cabeçalho das telas e dos documentos). */
  @Get()
  @AnyMember()
  async get(
    @CurrentTenant() tenant: TenantRequestContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ file_id: string | null }>(sql`
        select value->>'fileId' as file_id from core.tenant_settings
        where key = ${COAT_OF_ARMS_SETTING}`);
      if (!rows[0]?.file_id) {
        throw new ProblemException('notFound', 'O órgão ainda não cadastrou o brasão.');
      }
      return this.files.open(tx, rows[0].file_id);
    });
    res.setHeader('content-type', file.mimeType);
    res.setHeader('content-length', String(file.sizeBytes));
    res.setHeader('cache-control', 'private, max-age=300');
    res.setHeader('x-content-type-options', 'nosniff');
    return new StreamableFile(file.stream);
  }

  /** Envia o brasão (multipart: `arquivo` e `reason`). */
  @Put()
  @RequirePermission('core:settings:update')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('arquivo', { limits: { fileSize: MAX_BYTES + 1, files: 1 } }))
  replace(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const body = parseBody(reasonBody, raw);
    if (!file) fieldError('arquivo', 'anexe a imagem do brasão');
    return this.tenantDb.run(tenant, async (tx) => {
      const stored = await this.files.store(
        tx,
        tenant,
        {
          buffer: file.buffer,
          originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        },
        { allowed: [MIME.png, MIME.jpeg], maxBytes: MAX_BYTES },
      );
      const value = { fileId: stored.id, name: stored.name, sha256: stored.sha256 };
      const { rows } = await tx.execute<{ value: unknown }>(sql`
        select value from core.tenant_settings where key = ${COAT_OF_ARMS_SETTING}`);
      await tx.execute(sql`
        insert into core.tenant_settings (tenant_id, key, value, created_by, updated_by)
        values (${tenant.tenantId}, ${COAT_OF_ARMS_SETTING}, ${JSON.stringify(value)}::jsonb,
          ${tenant.userId}, ${tenant.userId})
        on conflict (tenant_id, key)
        do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
      await this.audit.record(tx, tenant, {
        action: 'organization.coat_of_arms_updated',
        entityType: 'tenant_setting',
        before: rows[0] ? { key: COAT_OF_ARMS_SETTING, value: rows[0].value } : undefined,
        after: { key: COAT_OF_ARMS_SETTING, value },
        reason: body.reason,
      });
      return value;
    });
  }

  @Delete()
  @RequirePermission('core:settings:update')
  remove(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(reasonBody, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ value: unknown }>(sql`
        delete from core.tenant_settings where key = ${COAT_OF_ARMS_SETTING} returning value`);
      if (!rows[0]) throw new ProblemException('notFound', 'O órgão não tem brasão cadastrado.');
      await this.audit.record(tx, tenant, {
        action: 'organization.coat_of_arms_removed',
        entityType: 'tenant_setting',
        before: { key: COAT_OF_ARMS_SETTING, value: rows[0].value },
        reason: body.reason,
      });
      return { removed: true };
    });
  }
}
