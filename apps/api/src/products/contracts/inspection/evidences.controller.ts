/// <reference types="multer" />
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
  EVIDENCE_MAX_BYTES,
  evidenceCreateSchema,
  reasonBodySchema,
  type EvidenceCreateInput,
  type EvidenceSummary,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { MIME, mimeLabel } from '../../../core/files/file-type';
import { FilesService } from '../../../core/files/files.service';
import {
  type ImageMetadata,
  canStripMetadata,
  readImageMetadata,
  stripImageMetadata,
} from '../../../core/files/image-metadata';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { inspectionEvidenceFilter, listEvidences } from './evidences';

const READ = 'contracts:inspection:read';
const MANAGE = 'contracts:inspection:evidence_manage';

/** Formatos aceitos como evidência. */
export const EVIDENCE_MIME_TYPES = [
  MIME.pdf,
  MIME.png,
  MIME.jpeg,
  MIME.webp,
  MIME.heic,
  MIME.docx,
  MIME.xlsx,
  MIME.odt,
  MIME.ods,
] as const;

const multipart = z.object({ dados: z.string().max(5000).optional() });

interface InspectionRef extends Record<string, unknown> {
  id: string;
  contract_id: string;
  status: string;
  number: number;
  year: number;
}

/**
 * Evidências da fiscalização (fase 05): fotos e documentos anexados à inspeção ou a uma resposta
 * do checklist, com a inspeção em andamento. O formato é reconhecido pelo conteúdo; documentos com
 * macros são recusados. A localização só fica guardada com o consentimento de quem envia: sem ele,
 * os metadados embutidos na foto (EXIF/XMP) são retirados antes de guardar, e ficam registrados
 * os dois hashes, do arquivo recebido e do guardado. Com o antivírus ligado, o download só é
 * liberado depois da verificação. Todo download fica no log de auditoria.
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class EvidencesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly files: FilesService,
  ) {}

  @Get('inspections/:id/evidences')
  @RequirePermission(READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ items: EvidenceSummary[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.loadInspection(tx, tenant, id);
      return { items: await listEvidences(tx, inspectionEvidenceFilter(id)) };
    });
  }

  /**
   * Anexa uma evidência (multipart: `arquivo` e, opcionalmente, `dados` em JSON com descrição,
   * pergunta do checklist, data da captura e localização consentida).
   */
  @Post('inspections/:id/evidences')
  @RequirePermission(MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: EVIDENCE_MAX_BYTES + 1, files: 1 } }),
  )
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<EvidenceSummary> {
    const { dados } = parseBody(multipart, raw);
    let parsed: unknown = {};
    if (dados) {
      try {
        parsed = JSON.parse(dados);
      } catch {
        fieldError('dados', 'dados da evidência em formato inválido');
      }
    }
    const body = parseBody(evidenceCreateSchema, parsed);
    if (!file) fieldError('arquivo', 'anexe o arquivo da evidência');
    return this.tenantDb.run(tenant, async (tx) => {
      const insp = await this.loadForWrite(tx, tenant, id);
      let responseId: string | null = null;
      if (body.checklistItemId) {
        const { rows } = await tx.execute<{ id: string }>(sql`
          select id from contracts.inspection_checklist_responses
          where inspection_id = ${id} and template_item_id = ${body.checklistItemId}`);
        if (!rows[0]) {
          fieldError('checklistItemId', 'responda a pergunta antes de anexar a evidência');
        }
        responseId = rows[0].id;
      }

      // Preenchido pelo `prepare`, que roda dentro do store.
      const seen: { meta: ImageMetadata | null; stripped: boolean } = {
        meta: null,
        stripped: false,
      };
      const stored = await this.files.store(
        tx,
        tenant,
        {
          buffer: file.buffer,
          originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        },
        {
          allowed: EVIDENCE_MIME_TYPES,
          maxBytes: EVIDENCE_MAX_BYTES,
          prepare: (buffer, mime) => {
            if (mime === MIME.heic && !body.locationConsent) {
              fieldError(
                'locationConsent',
                'fotos HEIC podem trazer a localização e ela não pode ser retirada aqui: ' +
                  'autorize o registro da localização ou envie a foto em JPEG',
              );
            }
            seen.meta = readImageMetadata(buffer, mime);
            if (body.locationConsent || !canStripMetadata(mime) || !seen.meta?.embedded) {
              return buffer;
            }
            seen.stripped = true;
            return stripImageMetadata(buffer, mime);
          },
        },
      );
      const evidence = buildEvidenceData(body, seen.meta, {
        format: mimeLabel(stored.mimeType),
        stripped: seen.stripped,
        antivirus: stored.status === 'pending' ? 'pendente' : 'desativado',
      });

      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.inspection_evidences (tenant_id, contract_id, file_id,
          received_sha256, description, inspection_id, checklist_response_id, captured_at,
          location_consent, latitude, longitude, location_accuracy_m, metadata, created_by,
          updated_by)
        values (${tenant.tenantId}, ${insp.contract_id}, ${stored.id}, ${stored.receivedSha256},
          ${body.description ?? null}, ${responseId ? null : id}, ${responseId},
          ${evidence.capturedAt}, ${body.locationConsent}, ${evidence.latitude},
          ${evidence.longitude}, ${evidence.accuracyM}, ${JSON.stringify(evidence.metadata)}::jsonb,
          ${tenant.userId}, ${tenant.userId})
        returning id`);
      const evidenceId = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'inspection_evidence.created',
        entityType: 'inspection_evidence',
        entityId: evidenceId,
        after: {
          inspectionId: id,
          checklistItemId: body.checklistItemId ?? null,
          file: { id: stored.id, name: stored.name, sha256: stored.sha256 },
          receivedSha256: stored.receivedSha256,
          locationConsent: body.locationConsent,
          metadataRemoved: seen.stripped,
        },
      });
      return (await listEvidences(tx, sql`e.id = ${evidenceId}`))[0]!;
    });
  }

  /** Baixa o arquivo da evidência; o download fica registrado na auditoria. */
  @Get('inspection-evidences/:id/file')
  @RequirePermission(READ)
  async download(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const ev = await this.loadEvidence(tx, tenant, id);
      const opened = await this.files.open(tx, ev.file_id);
      await this.audit.record(tx, tenant, {
        action: 'inspection_evidence.downloaded',
        entityType: 'inspection_evidence',
        entityId: id,
        after: { fileId: ev.file_id, name: opened.name },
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

  /** Cancela a evidência (com motivo), enquanto a inspeção está em andamento. */
  @Post('inspection-evidences/:id/cancel')
  @RequirePermission(MANAGE)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const ev = await this.loadEvidence(tx, tenant, id);
      await this.loadForWrite(tx, tenant, ev.inspection_id);
      if (ev.status !== 'ativa') {
        throw new ProblemException('invalidState', 'A evidência já está cancelada.');
      }
      await tx.execute(sql`
        update contracts.inspection_evidences
        set status = 'cancelada', status_reason = ${body.reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'inspection_evidence.cancelled',
        entityType: 'inspection_evidence',
        entityId: id,
        reason: body.reason,
        after: { status: 'cancelada' },
      });
      return { id, status: 'cancelada' };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async loadInspection(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<InspectionRef> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<InspectionRef>(sql`
      select i.id, i.contract_id, i.status, i.number, i.year
      from contracts.inspections i
      join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
      where i.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Inspeção não encontrada.');
    return rows[0];
  }

  /** Inspeção em andamento, com designação vigente de quem anexa; trava a linha. */
  private async loadForWrite(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const insp = await this.loadInspection(tx, tenant, id);
    await this.access.lockForInspection(tx, tenant, insp.contract_id, MANAGE);
    const { rows } = await tx.execute<{ status: string }>(sql`
      select status from contracts.inspections where id = ${id} for update`);
    if (rows[0]!.status !== 'em_andamento') {
      throw new ProblemException(
        'invalidState',
        'Evidências são anexadas ou canceladas com a inspeção em andamento.',
      );
    }
    return insp;
  }

  private async loadEvidence(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<{
      id: string;
      file_id: string;
      status: string;
      inspection_id: string;
    }>(sql`
      select e.id, e.file_id, e.status,
        coalesce(e.inspection_id, r.inspection_id) as inspection_id
      from contracts.inspection_evidences e
      join contracts.contracts c on c.tenant_id = e.tenant_id and c.id = e.contract_id
      left join contracts.inspection_checklist_responses r
        on r.tenant_id = e.tenant_id and r.id = e.checklist_response_id
      where e.id = ${id} and c.deleted_at is null and ${v.where}
        and coalesce(e.inspection_id, r.inspection_id) is not null`);
    if (!rows[0]) throw new ProblemException('notFound', 'Evidência não encontrada.');
    return rows[0];
  }
}

/**
 * Junta o que veio do formulário com o que a foto trazia. A data informada pelo dispositivo
 * prevalece; a da câmera só vale como data da captura quando traz o fuso. A localização da foto
 * só é usada com consentimento e quando o dispositivo não mandou a sua.
 */
export function buildEvidenceData(
  body: EvidenceCreateInput,
  meta: ImageMetadata | null,
  info: { format: string; stripped: boolean; antivirus: 'pendente' | 'desativado' },
) {
  const metadata: Record<string, unknown> = {
    formato: info.format,
    antivirus: info.antivirus,
    metadadosRetirados: info.stripped,
  };
  if (meta?.make || meta?.model) {
    metadata.camera = [meta.make, meta.model].filter(Boolean).join(' ');
  }
  if (meta?.capturedAt) metadata.dataCamera = meta.capturedAt + (meta.capturedAtOffset ?? '');
  if (meta?.gps) metadata.fotoTinhaLocalizacao = true;

  let capturedAt: string | null = body.capturedAt ?? null;
  if (!capturedAt && meta?.capturedAt && meta.capturedAtOffset) {
    capturedAt = new Date(meta.capturedAt + meta.capturedAtOffset).toISOString();
  }

  let latitude: number | null = null;
  let longitude: number | null = null;
  let accuracyM: number | null = null;
  if (body.locationConsent) {
    if (typeof body.latitude === 'number' && typeof body.longitude === 'number') {
      latitude = body.latitude;
      longitude = body.longitude;
      accuracyM = body.accuracyM ?? null;
      metadata.origemLocalizacao = 'dispositivo';
    } else if (meta?.gps) {
      latitude = meta.gps.latitude;
      longitude = meta.gps.longitude;
      metadata.origemLocalizacao = 'foto';
    }
  }
  return { capturedAt, latitude, longitude, accuracyM, metadata };
}
