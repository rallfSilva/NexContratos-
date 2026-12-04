import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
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
  FINANCE_FILE_PURPOSES,
  type FinanceFilePurpose,
  type FinanceFileUpload,
} from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import type { Response } from 'express';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { FINANCE_READ } from './shared';

/** Permissão de quem registra o ato a que o arquivo pertence. */
const PURPOSE_PERMISSION: Record<FinanceFilePurpose, string> = {
  nota_fiscal: 'contracts:invoice:create',
  liquidacao: 'contracts:settlement:create',
  pagamento: 'contracts:payment:create',
};

const multipart = z.object({ dados: z.string().max(2000) });
const uploadSchema = z.object({
  purpose: z.enum(Object.keys(FINANCE_FILE_PURPOSES) as [FinanceFilePurpose], {
    message: 'finalidade inválida',
  }),
});

/**
 * Arquivos do financeiro (pendência da fase 06): a tela envia o arquivo antes de gravar a nota, a
 * liquidação ou o pagamento e usa o `fileId` devolvido. O arquivo fica no armazenamento do órgão
 * com SHA-256 e antivírus, e só é baixado por quem vê o contrato do registro que o cita.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class FinanceFilesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ContractAccess,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  /** Envia o arquivo (multipart: `dados` com `{ purpose }` e `arquivo`, PDF, PNG ou JPEG). */
  @Post('contracts/:id/finance/files')
  @RequirePermission(FINANCE_READ)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: DOCUMENT_MAX_BYTES + 1, files: 1 } }),
  )
  upload(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<FinanceFileUpload> {
    const { dados } = parseBody(multipart, raw);
    let parsed: unknown;
    try {
      parsed = JSON.parse(dados);
    } catch {
      fieldError('dados', 'metadados do arquivo em formato inválido');
    }
    const body = parseBody(uploadSchema, parsed);
    if (!file) fieldError('arquivo', 'anexe o arquivo');
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.lockForWrite(tx, tenant, contractId, PURPOSE_PERMISSION[body.purpose]);
      const stored = await this.files.store(
        tx,
        tenant,
        {
          buffer: file.buffer,
          originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        },
        { allowed: DOCUMENT_MIME_TYPES, maxBytes: DOCUMENT_MAX_BYTES },
      );
      await this.audit.record(tx, tenant, {
        action: 'finance_file.uploaded',
        entityType: 'file',
        entityId: stored.id,
        after: { contractId, purpose: body.purpose, name: stored.name, sha256: stored.sha256 },
      });
      return { fileId: stored.id, name: stored.name, sha256: stored.sha256 };
    });
  }

  /** Baixa o arquivo citado por nota, liquidação, pagamento ou glosa de contrato visível. */
  @Get('finance/files/:fileId')
  @RequirePermission(FINANCE_READ)
  async download(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ contract_id: string }>(sql`
        select contract_id from contracts.invoices where file_id = ${fileId}
        union select contract_id from contracts.liquidations where file_id = ${fileId}
        union select contract_id from contracts.payments where file_id = ${fileId}
        union select contract_id from contracts.glosas where file_id = ${fileId}`);
      if (rows.length === 0) throw new ProblemException('notFound', 'Arquivo não encontrado.');
      let visible = false;
      for (const r of rows) {
        try {
          await this.access.findVisible(tx, tenant, r.contract_id);
          visible = true;
          break;
        } catch (error) {
          if (!(error instanceof ProblemException)) throw error;
        }
      }
      if (!visible) throw new ProblemException('notFound', 'Arquivo não encontrado.');
      return this.files.open(tx, fileId);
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
}
