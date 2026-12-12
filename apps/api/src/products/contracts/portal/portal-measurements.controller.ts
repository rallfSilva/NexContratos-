/// <reference types="multer" />
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  type ContractInvoiceSubmission,
  PORTAL_ATTACHMENT_MAX_FILES,
  PORTAL_DOCUMENT_MAX_BYTES,
  type PortalInvoiceSubmission,
  type PortalMeasurementDetail,
  type PortalProfile,
  invoiceLinkSchema,
  portalInvoiceSchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import type { Request } from 'express';
import { z } from 'zod';
import {
  Portal,
  RequireModule,
  RequirePermission,
} from '../../../common/policy/access-policy.decorators';
import { fieldError, mapConstraint } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { RateLimit } from '../../../core/rate-limit/rate-limit.guard';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { contractorDocuments, storeContractorDocuments, toPortalDocument } from './contractor-docs';
import { PortalAccess } from './portal-access.service';
import { PortalNotifier } from './portal-notify';
import { PORTAL_MODULE } from './portal.guard';

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const multipart = z.object({ dados: z.string().min(2, 'envie os dados') });

function parseJson(raw: unknown): unknown {
  const { dados } = parseBody(multipart, raw);
  try {
    return JSON.parse(dados);
  } catch {
    fieldError('dados', 'dados em formato inválido');
  }
}

const uploads = () =>
  UseInterceptors(
    FilesInterceptor('arquivos', PORTAL_ATTACHMENT_MAX_FILES, {
      limits: { fileSize: PORTAL_DOCUMENT_MAX_BYTES + 1, files: PORTAL_ATTACHMENT_MAX_FILES },
    }),
  );

interface InvoiceRow extends Record<string, unknown> {
  id: string;
  document_id: string;
  number: string;
  series: string;
  issued_on: string;
  declared_amount: string;
  measurement_id: string | null;
  measurement_code: string | null;
  created_at: Date;
  sent_by: string | null;
  file_name: string;
  file_status: string;
  invoice_id: string | null;
  invoice_number: string | null;
  linked_by: string | null;
  linked_at: Date | null;
}

export async function invoiceSubmissions(tx: Transaction, where: SQL): Promise<InvoiceRow[]> {
  const { rows } = await tx.execute<InvoiceRow>(sql`
    select s.id, s.document_id, s.number, s.series, s.issued_on::text as issued_on,
      s.declared_amount::text as declared_amount, s.measurement_id,
      me.number || '/' || me.year as measurement_code, s.created_at, pa.full_name as sent_by,
      f.original_name as file_name, f.status as file_status, s.invoice_id,
      i.number as invoice_number, lu.full_name as linked_by, s.linked_at
    from contracts.portal_invoice_submissions s
    join contracts.contract_documents d on d.tenant_id = s.tenant_id and d.id = s.document_id
    join core.files f on f.tenant_id = d.tenant_id and f.id = d.file_id
    left join contracts.contract_measurements me
      on me.tenant_id = s.tenant_id and me.id = s.measurement_id
    left join contracts.portal_accounts pa on pa.tenant_id = s.tenant_id and pa.id = s.account_id
    left join contracts.invoices i on i.tenant_id = s.tenant_id and i.id = s.invoice_id
    left join core.users lu on lu.id = s.linked_by
    where ${where}
    order by s.created_at desc
    limit 300`);
  return rows;
}

export const toPortalInvoice = (r: InvoiceRow): PortalInvoiceSubmission => ({
  id: r.id,
  documentId: r.document_id,
  number: r.number,
  series: r.series,
  issuedOn: r.issued_on,
  declaredAmount: r.declared_amount,
  measurement: r.measurement_id
    ? { id: r.measurement_id, code: `Medição ${r.measurement_code}` }
    : null,
  sentAt: iso(r.created_at)!,
  sentBy: r.sent_by,
  fileName: r.file_name,
  fileStatus: r.file_status,
  registered: r.invoice_id !== null,
});

export const toContractInvoice = (r: InvoiceRow): ContractInvoiceSubmission => ({
  ...toPortalInvoice(r),
  invoice: r.invoice_id ? { id: r.invoice_id, number: r.invoice_number ?? '' } : null,
  linkedBy: r.linked_by,
  linkedAt: iso(r.linked_at),
});

/** Medição disponibilizada à conta (mesmo 404 para inexistente, não disponibilizada ou outra). */
const SHARED_MEASUREMENT = (id: string) => sql`
  select m.id, m.contract_id, c.number as contract_number, m.number, m.year,
    m.period_start::text as period_start, m.period_end::text as period_end, m.status,
    case when m.status = 'devolvida' then coalesce(m.decision_opinion, m.status_reason) end
      as return_reason
  from contracts.contract_measurements m
  join contracts.contracts c on c.tenant_id = m.tenant_id and c.id = m.contract_id
  join contracts.portal_shares ps on ps.tenant_id = m.tenant_id and ps.resource_type = 'measurement'
    and ps.resource_id = m.id and ps.revoked_at is null
  where m.id = ${id} and m.status not in ('rascunho', 'cancelada')`;

interface MeasurementRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  contract_number: string;
  number: number;
  year: number;
  period_start: string;
  period_end: string;
  status: string;
  return_reason: string | null;
}

/**
 * Medições e notas fiscais no portal (fase 13, entrega 5). A contratada vê as medições
 * disponibilizadas, envia documentos de medição e o arquivo da nota fiscal. Nada disso cria nem
 * altera registro financeiro: o servidor registra a nota em `invoices` e liga ao envio.
 */
@ApiTags('Portal do Contratado')
@Controller({ path: 'portal', version: '1' })
@RateLimit('portal')
export class PortalMeasurementsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PortalAccess,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly notifier: PortalNotifier,
  ) {}

  @Get('measurements/:id')
  @Portal()
  measurement(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalMeasurementDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.loadMeasurement(tx, req, id);
      return this.measurementDetail(tx, row, profile);
    });
  }

  /** Documentos de medição (planilhas, relatórios, fotos): entram "aguardando análise". */
  @Post('measurements/:id/documents')
  @Portal()
  @RateLimit('portal-upload')
  @ApiConsumes('multipart/form-data')
  @uploads()
  sendMeasurementDocuments(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<PortalMeasurementDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.loadMeasurement(tx, req, id);
      this.requireAction(profile);
      if (!files?.length) fieldError('arquivos', 'anexe os documentos da medição');
      const accountId = this.account(tenant);
      const ids = await storeContractorDocuments(tx, tenant, this.files, files, {
        contractId: row.contract_id,
        accountId,
        kind: 'documento_medicao',
        title: (name) => `Medição ${row.number}/${row.year} (${name})`,
        measurementId: id,
      });
      await this.audit.record(tx, tenant, {
        action: 'portal_measurement.documents_sent',
        entityType: 'contract_measurement',
        entityId: id,
        after: { contractId: row.contract_id, documents: ids },
      });
      await this.notifier.toTeam(
        tx,
        tenant,
        row.contract_id,
        `A contratada enviou documentos da medição ${row.number}/${row.year} do contrato ${row.contract_number}`,
        `/contratos/${row.contract_id}?aba=portal`,
      );
      return this.measurementDetail(tx, row, profile);
    });
  }

  @Get('contracts/:id/invoices')
  @Portal()
  invoices(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<{ items: PortalInvoiceSubmission[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.contractOr404(tx, req, contractId);
      const rows = await invoiceSubmissions(tx, sql`s.contract_id = ${contractId}`);
      return { items: rows.map(toPortalInvoice) };
    });
  }

  /**
   * Envio da nota fiscal: um arquivo e os dados declarados (número, série, emissão, valor e, se
   * houver, a medição). Envio de NF não é atesto, liquidação nem autorização de pagamento.
   */
  @Post('contracts/:id/invoices')
  @Portal()
  @RateLimit('portal-upload')
  @ApiConsumes('multipart/form-data')
  @uploads()
  sendInvoice(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<PortalInvoiceSubmission> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { profile } = await this.access.contractOr404(tx, req, contractId);
      const body = parseBody(portalInvoiceSchema, parseJson(raw));
      this.requireAction(profile);
      if (files?.length !== 1) fieldError('arquivos', 'anexe o arquivo da nota fiscal');
      let measurement: MeasurementRow | undefined;
      if (body.measurementId) {
        const { rows } = await tx.execute<MeasurementRow>(SHARED_MEASUREMENT(body.measurementId));
        measurement = rows[0];
        if (!measurement || measurement.contract_id !== contractId) {
          fieldError('measurementId', 'medição não encontrada neste contrato');
        }
      }
      const accountId = this.account(tenant);
      const series = body.series?.trim() ?? '';
      const [documentId] = await storeContractorDocuments(tx, tenant, this.files, files, {
        contractId,
        accountId,
        kind: 'nota_fiscal',
        title: () => `Nota fiscal nº ${body.number}${series ? ` série ${series}` : ''}`,
        description: `Dados informados pela contratada: emissão em ${body.issuedOn}, valor R$ ${body.amount}.`,
        measurementId: body.measurementId ?? null,
      });
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.portal_invoice_submissions (tenant_id, contract_id, document_id,
          measurement_id, account_id, number, series, issued_on, declared_amount, created_by,
          updated_by)
        values (${tenant.tenantId}, ${contractId}, ${documentId!}, ${body.measurementId ?? null},
          ${accountId}, ${body.number}, ${series}, ${body.issuedOn}, ${body.amount}, ${accountId},
          ${accountId})
        returning id`);
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'portal_invoice.sent',
        entityType: 'portal_invoice_submission',
        entityId: id,
        after: { contractId, number: body.number, measurementId: body.measurementId ?? null },
      });
      const { rows: c } = await tx.execute<{ number: string }>(sql`
        select number from contracts.contracts where id = ${contractId}`);
      await this.notifier.toTeam(
        tx,
        tenant,
        contractId,
        `A contratada enviou a nota fiscal nº ${body.number} do contrato ${c[0]?.number ?? ''}`,
        `/contratos/${contractId}?aba=portal`,
      );
      const [row] = await invoiceSubmissions(tx, sql`s.id = ${id}`);
      return toPortalInvoice(row!);
    });
  }

  // -------------------------------------------------------------------------------------------

  private account(tenant: TenantRequestContext): string {
    const id = tenant.external?.accountId;
    if (!id) throw new ProblemException('forbidden');
    return id;
  }

  private requireAction(profile: PortalProfile): void {
    if (profile !== 'atuacao') {
      throw new ProblemException(
        'forbidden',
        'Seu perfil neste contrato é só de consulta: você vê, mas não envia nem responde.',
      );
    }
  }

  private async loadMeasurement(
    tx: Transaction,
    req: Request,
    id: string,
  ): Promise<{ row: MeasurementRow; profile: PortalProfile }> {
    const { rows: base } = await tx.execute<{ contract_id: string }>(sql`
      select contract_id from contracts.contract_measurements where id = ${id}`);
    if (!base[0]) throw new ProblemException('notFound', 'Medição não encontrada.');
    const { profile } = await this.access.contractOr404(tx, req, base[0].contract_id);
    const { rows } = await tx.execute<MeasurementRow>(SHARED_MEASUREMENT(id));
    if (!rows[0]) throw new ProblemException('notFound', 'Medição não encontrada.');
    return { row: rows[0], profile };
  }

  private async measurementDetail(
    tx: Transaction,
    row: MeasurementRow,
    profile: PortalProfile,
  ): Promise<PortalMeasurementDetail> {
    const canAct = profile === 'atuacao';
    const docs = await contractorDocuments(
      tx,
      sql`d.measurement_id = ${row.id} and d.kind <> 'nota_fiscal'`,
    );
    const invoices = await invoiceSubmissions(tx, sql`s.measurement_id = ${row.id}`);
    return {
      id: row.id,
      code: `${row.number}/${row.year}`,
      contractId: row.contract_id,
      contractNumber: row.contract_number,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      status: row.status,
      returnReason: row.return_reason,
      documents: docs.map((d) => toPortalDocument(d, canAct)),
      invoices: invoices.map(toPortalInvoice),
      can: { send: canAct },
    };
  }
}

/**
 * Lado do órgão: liga a nota enviada pela contratada à nota registrada no financeiro. O registro
 * em `invoices` segue o fluxo da fase de finanças; aqui só se aponta qual é.
 */
@ApiTags('Portal do Contratado (gestão interna)')
@Controller({ version: '1' })
@RequireModule(PORTAL_MODULE)
export class PortalInvoiceLinkController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly contracts: ContractAccess,
  ) {}

  @Post('portal-invoices/:id/link')
  @RequirePermission('contracts:invoice:create')
  link(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ContractInvoiceSubmission> {
    const body = parseBody(invoiceLinkSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ contract_id: string; invoice_id: string | null }>(sql`
        select contract_id, invoice_id from contracts.portal_invoice_submissions where id = ${id}`);
      const sub = rows[0];
      if (!sub) throw new ProblemException('notFound', 'Nota enviada não encontrada.');
      await this.contracts.lockForWrite(tx, tenant, sub.contract_id, 'contracts:invoice:create');
      if (sub.invoice_id) {
        throw new ProblemException('invalidState', 'Esta nota já foi ligada a um registro.');
      }
      try {
        await tx.execute(sql`
          update contracts.portal_invoice_submissions
          set invoice_id = ${body.invoiceId}, linked_at = now(), linked_by = ${tenant.userId},
            updated_by = ${tenant.userId}
          where id = ${id}`);
      } catch (error) {
        mapConstraint(error, {
          portal_invoice_submissions_same_contract: {
            field: 'invoiceId',
            message: 'a nota registrada é de outro contrato',
          },
          portal_invoice_submissions_invoice_fk: {
            field: 'invoiceId',
            message: 'nota registrada não encontrada',
          },
          portal_invoice_submissions_invoice_key: {
            field: 'invoiceId',
            message: 'esta nota registrada já está ligada a outro envio',
          },
        });
      }
      await this.audit.record(tx, tenant, {
        action: 'portal_invoice.linked',
        entityType: 'portal_invoice_submission',
        entityId: id,
        after: { invoiceId: body.invoiceId, contractId: sub.contract_id },
      });
      const [row] = await invoiceSubmissions(tx, sql`s.id = ${id}`);
      return toContractInvoice(row!);
    });
  }
}
