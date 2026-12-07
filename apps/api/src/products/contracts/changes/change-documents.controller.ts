import { createHash } from 'node:crypto';
import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  CHANGE_REPORT_KINDS,
  CHANGE_TEMPLATE_KINDS,
  VERIFICATION_CODE_PATTERN,
  changeReportListQuerySchema,
  changeReportRequestSchema,
  changeTemplateInputSchema,
  changeTemplateUpdateSchema,
  documentDraftSchema,
  type ChangeDocumentReportKind,
  type ChangeDocumentTemplate,
  type ChangeReportRequestInput,
  type ChangeReportSummary,
  type ChangeTemplateKind,
  type ChangeTrack,
  type DocumentDraftPreview,
  type InstrumentKind,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import {
  CHANGE_REPORT_NOTICE,
  TEMPLATE_FIELDS,
  buildChangeReport,
  fillTemplate,
  instrumentTitle,
  templateValues,
  unsafeTemplateReason,
} from '@nexmind/database/reports';
import type { Response } from 'express';
import {
  RequireModule,
  RequirePermission,
  AllowWhenReadOnly,
} from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { buildXlsx, type XlsxCell, type XlsxSheet } from '@nexmind/shared/spreadsheet';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { iso } from '../inspection/record-history';
import { REPORT_REQUESTED_EVENT, newVerificationCode } from '../inspection/reports.controller';
import { KIND_PERMISSION } from './instruments.controller';
import {
  CHANGE_CONFIGURE,
  CHANGE_DECIDE,
  CHANGE_READ,
  CHANGE_REVIEW,
  TRACK_PERMISSION,
} from './shared';

const EXPORT = 'contracts:contract:export';
const KINDS_SQL = sql`r.kind in ('alteracoes_contrato', 'alteracoes_consolidado', 'minuta_documento')`;

interface TemplateRow extends Record<string, unknown> {
  id: string;
  kind: ChangeTemplateKind;
  name: string;
  description: string | null;
  body_html: string;
  is_system: boolean;
  is_default: boolean;
  active: boolean;
  version: number;
  updated_at: Date;
  updated_by: string | null;
}

const TEMPLATE_SELECT = sql`
  select t.id, t.kind, t.name, t.description, t.body_html, t.is_system, t.is_default, t.active,
    t.version, t.updated_at, u.full_name as updated_by
  from contracts.change_document_templates t
  left join core.users u on u.id = t.updated_by`;

const toTemplate = (r: TemplateRow): ChangeDocumentTemplate => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  description: r.description,
  bodyHtml: r.body_html,
  isSystem: r.is_system,
  isDefault: r.is_default,
  active: r.active,
  version: r.version,
  updatedAt: iso(r.updated_at)!,
  updatedBy: r.updated_by,
});

interface ReportRow extends Record<string, unknown> {
  id: string;
  kind: ChangeDocumentReportKind;
  title: string;
  status: 'pendente' | 'emitido' | 'falhou';
  status_reason: string | null;
  contract_id: string | null;
  contract_number: string | null;
  period_start: string | null;
  period_end: string | null;
  verification_code: string;
  requested_by: string | null;
  created_at: Date;
  issued_at: Date | null;
  file_id: string | null;
  size_bytes: string | null;
}

const REPORT_SELECT = sql`
  select r.id, r.kind, r.title, r.status, r.status_reason, r.contract_id,
    c.number as contract_number, r.period_start::text as period_start,
    r.period_end::text as period_end, r.verification_code, u.full_name as requested_by,
    r.created_at, r.issued_at, r.file_id, f.size_bytes
  from contracts.report_issuances r
  left join contracts.contracts c on c.tenant_id = r.tenant_id and c.id = r.contract_id
  left join core.files f on f.tenant_id = r.tenant_id and f.id = r.file_id
  left join core.users u on u.id = r.created_by`;

const toReport = (r: ReportRow): ChangeReportSummary => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  status: r.status,
  statusReason: r.status_reason,
  contract:
    r.contract_id && r.contract_number ? { id: r.contract_id, number: r.contract_number } : null,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  verificationCode: r.verification_code,
  requestedBy: r.requested_by,
  createdAt: iso(r.created_at)!,
  issuedAt: iso(r.issued_at),
  sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
});

/** Lista vira literal de array do Postgres (o `sql` do drizzle expandiria em vários parâmetros). */
const toParam = (v: unknown): string | number | null =>
  Array.isArray(v) ? `{${v.map((x) => String(x)).join(',')}}` : (v as string | number | null);

interface DraftTarget {
  contractId: string;
  kind: ChangeTemplateKind;
  label: string;
  instrumentId: string | null;
  changeId: string | null;
}

/**
 * Modelos de documento das alterações, minutas em PDF com a marca "MINUTA" e relatórios das
 * alterações (fase 07, entrega 6b). PDFs saem pelo worker, na esteira de relatórios com código de
 * verificação; a planilha XLSX dos relatórios sai na hora, com os mesmos dados.
 */
@ApiTags('Alterações contratuais')
@Controller({ version: '1' })
@RequireModule('contracts.amendments')
export class ChangeDocumentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ContractAccess,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly files: FilesService,
  ) {}

  // ----------------------------------------------------------------------------- modelos

  @Get('change-document-templates')
  @RequirePermission(CHANGE_READ)
  templates(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query('kind') kind?: string,
  ): Promise<{ items: ChangeDocumentTemplate[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const filter = kind && kind in CHANGE_TEMPLATE_KINDS ? sql`where t.kind = ${kind}` : sql``;
      const { rows } = await tx.execute<TemplateRow>(
        sql`${TEMPLATE_SELECT} ${filter} order by t.kind, t.is_default desc, t.active desc, t.name`,
      );
      return { items: rows.map(toTemplate) };
    });
  }

  @Get('change-document-templates/fields')
  @RequirePermission(CHANGE_READ)
  fields(): { items: { key: string; label: string }[] } {
    return {
      items: Object.entries(TEMPLATE_FIELDS).map(([key, label]) => ({ key, label })),
    };
  }

  @Get('change-document-templates/:id')
  @RequirePermission(CHANGE_READ)
  template(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ChangeDocumentTemplate> {
    return this.tenantDb.run(tenant, async (tx) => toTemplate(await this.loadTemplate(tx, id)));
  }

  @Post('change-document-templates')
  @RequirePermission(CHANGE_CONFIGURE)
  createTemplate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(changeTemplateInputSchema, raw);
    this.assertSafe(body.bodyHtml);
    return this.tenantDb.run(tenant, async (tx) => {
      if (body.isDefault) await this.clearDefault(tx, body.kind);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.change_document_templates
          (tenant_id, kind, name, description, body_html, is_default, created_by, updated_by)
        values (${tenant.tenantId}, ${body.kind}, ${body.name}, ${body.description ?? null},
          ${body.bodyHtml}, ${body.isDefault ?? false}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      await this.audit.record(tx, tenant, {
        action: 'change_template.created',
        entityType: 'change_document_template',
        entityId: rows[0]!.id,
        after: { kind: body.kind, name: body.name, isDefault: body.isDefault ?? false },
      });
      return { id: rows[0]!.id };
    });
  }

  @Patch('change-document-templates/:id')
  @RequirePermission(CHANGE_CONFIGURE)
  updateTemplate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ChangeDocumentTemplate> {
    const body = parseBody(changeTemplateUpdateSchema, raw);
    if (body.bodyHtml !== undefined) this.assertSafe(body.bodyHtml);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadTemplate(tx, id);
      if (body.active === false && (body.isDefault ?? before.is_default)) {
        fieldError('active', 'o modelo padrão não pode ser desativado: escolha outro padrão antes');
      }
      if (body.isDefault) await this.clearDefault(tx, before.kind, id);
      const columns: Record<string, string> = {
        name: 'name',
        description: 'description',
        bodyHtml: 'body_html',
        isDefault: 'is_default',
        active: 'active',
      };
      const fields = Object.keys(columns).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await tx.execute(sql`
          update contracts.change_document_templates set
            ${sql.join(
              fields.map(
                (k) =>
                  sql`${sql.raw(columns[k]!)} = ${(body as Record<string, unknown>)[k] as string}`,
              ),
              sql`, `,
            )},
            updated_by = ${tenant.userId}
          where id = ${id}`);
      }
      const after = await this.loadTemplate(tx, id);
      await this.audit.record(tx, tenant, {
        action: 'change_template.updated',
        entityType: 'change_document_template',
        entityId: id,
        before: { name: before.name, version: before.version, active: before.active },
        after: { name: after.name, version: after.version, active: after.active },
      });
      return toTemplate(after);
    });
  }

  // ----------------------------------------------------------------------------- minutas

  @Post('instruments/:id/draft/preview')
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequirePermission(CHANGE_READ)
  previewInstrument(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<DocumentDraftPreview> {
    const body = parseBody(documentDraftSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const target = await this.instrumentTarget(tx, tenant, id);
      return this.preview(tx, tenant, target, body.templateId ?? null);
    });
  }

  @Post('instruments/:id/draft')
  @RequirePermission(CHANGE_READ)
  draftInstrument(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ChangeReportSummary> {
    const body = parseBody(documentDraftSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const target = await this.instrumentTarget(tx, tenant, id);
      return this.requestDraft(tx, tenant, target, body.templateId ?? null);
    });
  }

  @Post('contract-changes/:id/draft/preview')
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequirePermission(CHANGE_READ)
  previewChange(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<DocumentDraftPreview> {
    const body = parseBody(documentDraftSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const target = await this.changeTarget(tx, tenant, id, body.kind ?? null, body.templateId);
      return this.preview(tx, tenant, target, body.templateId ?? null);
    });
  }

  @Post('contract-changes/:id/draft')
  @RequirePermission(CHANGE_READ)
  draftChange(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ChangeReportSummary> {
    const body = parseBody(documentDraftSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const target = await this.changeTarget(tx, tenant, id, body.kind ?? null, body.templateId);
      return this.requestDraft(tx, tenant, target, body.templateId ?? null);
    });
  }

  // ----------------------------------------------------------------------------- relatórios

  @Get('change-reports')
  @RequirePermission(CHANGE_READ)
  reports(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: ChangeReportSummary[] }> {
    const q = parseQuery(changeReportListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where: SQL[] = [KINDS_SQL, sql`r.created_by = ${tenant.userId}`];
      if (q.kind) where.push(sql`r.kind = ${q.kind}`);
      if (q.contractId) where.push(sql`r.contract_id = ${q.contractId}`);
      const { rows } = await tx.execute<ReportRow>(sql`
        ${REPORT_SELECT} where ${sql.join(where, sql` and `)}
        order by r.created_at desc limit ${q.limit}`);
      return { items: rows.map(toReport) };
    });
  }

  /** Confere um código de verificação de relatório ou minuta das alterações. */
  @Get('change-reports/verify/:code')
  @RequirePermission(CHANGE_READ)
  verify(@CurrentTenant() tenant: TenantRequestContext, @Param('code') rawCode: string) {
    const code = rawCode.trim().toUpperCase();
    if (!VERIFICATION_CODE_PATTERN.test(code)) fieldError('code', 'código em formato inválido');
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<ReportRow>(sql`
        ${REPORT_SELECT}
        where r.verification_code = ${code} and r.status = 'emitido' and ${KINDS_SQL}`);
      const r = rows[0];
      if (!r) return { valid: false, report: null };
      await this.audit.record(tx, tenant, {
        action: 'change_report.verified',
        entityType: 'inspection_report',
        entityId: r.id,
      });
      return { valid: true, report: toReport(r) };
    });
  }

  @Get('change-reports/:id')
  @RequirePermission(CHANGE_READ)
  report(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ChangeReportSummary> {
    return this.tenantDb.run(tenant, async (tx) => toReport(await this.loadReport(tx, tenant, id)));
  }

  @Post('change-reports')
  @AllowWhenReadOnly()
  @RequirePermission(EXPORT)
  createReport(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<ChangeReportSummary> {
    const body = parseBody(changeReportRequestSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.scope(tx, tenant, body);
      const serie = createHash('sha256')
        .update(
          JSON.stringify([
            tenant.userId,
            body.kind,
            body.contractId ?? null,
            body.organizationId ?? null,
            body.periodStart ?? null,
            body.periodEnd ?? null,
          ]),
        )
        .digest('hex')
        .slice(0, 32);
      return this.enqueue(tx, tenant, {
        kind: body.kind,
        title: scope.title,
        contractId: body.contractId ?? null,
        periodStart: body.periodStart ?? null,
        periodEnd: body.periodEnd ?? null,
        filters: {
          serie,
          organizationId: body.organizationId ?? null,
          contractIds: scope.contractIds,
        },
        audit: { action: 'change_report.requested', after: body },
      });
    });
  }

  @Get('change-reports-xlsx')
  @RequirePermission(EXPORT)
  async xlsx(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const body = parseQuery(changeReportRequestSchema, raw);
    const { buffer, name } = await this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.scope(tx, tenant, body);
      const data = await buildChangeReport(this.runner(tx), {
        kind: body.kind,
        contractId: body.contractId ?? null,
        organizationId: body.organizationId ?? null,
        periodStart: body.periodStart ?? null,
        periodEnd: body.periodEnd ?? null,
        contractIds: scope.contractIds,
      });
      const sheets: XlsxSheet[] = [
        {
          name: 'Resumo',
          headerRows: [0],
          widths: [40, 80],
          rows: [
            [scope.title],
            [],
            ...data.facts.map(([k, v]): XlsxCell[] => [k, v]),
            [],
            [CHANGE_REPORT_NOTICE],
          ],
        },
        ...data.sections.map((s) => ({
          name: s.title.slice(0, 31),
          headerRows: [0],
          widths: s.columns.map((c) => (c.kind === 'text' ? 28 : 16)),
          rows: [
            s.columns.map((c) => c.label),
            ...s.rows.map((row) =>
              row.map((cell, i): XlsxCell => {
                if (cell === null) return null;
                const kind = s.columns[i]?.kind;
                if (kind === 'money') return { money: String(cell) };
                if (kind === 'date') return { date: String(cell) };
                if (kind === 'number') return typeof cell === 'number' ? cell : String(cell);
                return String(cell);
              }),
            ),
          ],
        })),
      ];
      await this.audit.record(tx, tenant, {
        action: 'change_report.exported',
        entityType: 'change_report',
        after: { ...body, format: 'xlsx' },
      });
      const slug = scope.title
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase()
        .slice(0, 80);
      return { buffer: buildXlsx(sheets), name: `${slug}.xlsx` };
    });
    res.setHeader(
      'content-type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('content-disposition', `attachment; filename="${name}"`);
    res.setHeader('x-content-type-options', 'nosniff');
    return new StreamableFile(buffer);
  }

  @Get('change-reports/:id/file')
  @RequirePermission(CHANGE_READ)
  async download(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const r = await this.loadReport(tx, tenant, id);
      if (r.status !== 'emitido' || !r.file_id) {
        throw new ProblemException(
          'invalidState',
          r.status === 'pendente'
            ? 'O documento ainda está sendo gerado. Tente de novo em instantes.'
            : 'A geração falhou; peça uma nova emissão.',
        );
      }
      const opened = await this.files.open(tx, r.file_id);
      await this.audit.record(tx, tenant, {
        action: 'change_report.downloaded',
        entityType: 'inspection_report',
        entityId: id,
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

  // -----------------------------------------------------------------------------------------

  private assertSafe(body: string) {
    const reason = unsafeTemplateReason(body);
    if (reason) fieldError('bodyHtml', reason);
  }

  private async clearDefault(tx: Transaction, kind: string, except?: string) {
    await tx.execute(sql`
      update contracts.change_document_templates set is_default = false
      where kind = ${kind} and is_default ${except ? sql`and id <> ${except}` : sql``}`);
  }

  private async loadTemplate(tx: Transaction, id: string): Promise<TemplateRow> {
    const { rows } = await tx.execute<TemplateRow>(sql`${TEMPLATE_SELECT} where t.id = ${id}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Modelo não encontrado.');
    return rows[0];
  }

  private async pickTemplate(
    tx: Transaction,
    kind: ChangeTemplateKind,
    templateId: string | null,
  ): Promise<TemplateRow> {
    if (templateId) {
      const t = await this.loadTemplate(tx, templateId);
      if (t.kind !== kind) {
        fieldError('templateId', `o modelo é de outro tipo (${CHANGE_TEMPLATE_KINDS[t.kind]})`);
      }
      if (!t.active) fieldError('templateId', 'modelo desativado');
      return t;
    }
    const { rows } = await tx.execute<TemplateRow>(sql`
      ${TEMPLATE_SELECT} where t.kind = ${kind} and t.active
      order by t.is_default desc, t.updated_at desc limit 1`);
    if (!rows[0]) {
      fieldError('templateId', `não há modelo ativo de ${CHANGE_TEMPLATE_KINDS[kind]}`);
    }
    return rows[0];
  }

  private runner(tx: Transaction) {
    return async <T>(text: string, params: unknown[]): Promise<T[]> => {
      const parts = text.split(/\$(\d+)/);
      const chunks: SQL[] = parts.map((p, i) =>
        i % 2 === 0 ? sql.raw(p) : sql`${toParam(params[Number(p) - 1])}`,
      );
      return (await tx.execute(sql.join(chunks, sql``))).rows as T[];
    };
  }

  private async today(tx: Transaction, tenant: TenantRequestContext): Promise<string> {
    const { rows } = await tx.execute<{ today: string }>(sql`
      select (now() at time zone coalesce(
        (select timezone from core.tenants where id = ${tenant.tenantId}), 'America/Sao_Paulo'))::date::text
        as today`);
    return rows[0]!.today;
  }

  private async preview(
    tx: Transaction,
    tenant: TenantRequestContext,
    target: DraftTarget,
    templateId: string | null,
  ): Promise<DocumentDraftPreview> {
    const t = await this.pickTemplate(tx, target.kind, templateId);
    const { values } = await templateValues(
      this.runner(tx),
      { instrumentId: target.instrumentId, changeId: target.changeId },
      await this.today(tx, tenant),
    );
    const used = [...t.body_html.matchAll(/\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/g)].map((m) => m[1]!);
    const missing = [...new Set(used.filter((k) => !(k in values) || values[k] === ''))];
    return {
      template: { id: t.id, name: t.name, version: t.version },
      html: fillTemplate(t.body_html, values),
      missing,
    };
  }

  private async requestDraft(
    tx: Transaction,
    tenant: TenantRequestContext,
    target: DraftTarget,
    templateId: string | null,
  ): Promise<ChangeReportSummary> {
    const t = await this.pickTemplate(tx, target.kind, templateId);
    const serie = createHash('sha256')
      .update(
        JSON.stringify([tenant.userId, target.instrumentId, target.changeId, t.id, t.version]),
      )
      .digest('hex')
      .slice(0, 32);
    return this.enqueue(tx, tenant, {
      kind: 'minuta_documento',
      title: `Minuta: ${target.label}`,
      contractId: target.contractId,
      periodStart: null,
      periodEnd: null,
      filters: {
        serie,
        instrumentId: target.instrumentId,
        changeId: target.changeId,
        templateId: t.id,
        templateVersion: t.version,
        documentKind: target.kind,
      },
      audit: {
        action: 'change_draft.requested',
        after: { ...target, templateId: t.id, templateVersion: t.version },
      },
    });
  }

  private async enqueue(
    tx: Transaction,
    tenant: TenantRequestContext,
    r: {
      kind: ChangeDocumentReportKind;
      title: string;
      contractId: string | null;
      periodStart: string | null;
      periodEnd: string | null;
      filters: Record<string, unknown> & { serie: string };
      audit: { action: string; after: unknown };
    },
  ): Promise<ChangeReportSummary> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${r.filters.serie}))`);
    const { rows: pending } = await tx.execute<{ id: string }>(sql`
      select id from contracts.report_issuances
      where filters->>'serie' = ${r.filters.serie} and status = 'pendente' limit 1`);
    if (pending[0]) return toReport(await this.loadReport(tx, tenant, pending[0].id));
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into contracts.report_issuances (tenant_id, kind, title, contract_id,
        period_start, period_end, filters, verification_code, created_by, updated_by)
      values (${tenant.tenantId}, ${r.kind}, ${r.title}, ${r.contractId}, ${r.periodStart},
        ${r.periodEnd}, ${JSON.stringify(r.filters)}::jsonb, ${newVerificationCode()},
        ${tenant.userId}, ${tenant.userId})
      returning id`);
    const id = rows[0]!.id;
    await this.outbox.publish(tx, tenant, REPORT_REQUESTED_EVENT, { reportId: id });
    await this.audit.record(tx, tenant, {
      action: r.audit.action,
      entityType: 'inspection_report',
      entityId: id,
      after: r.audit.after,
    });
    return toReport(await this.loadReport(tx, tenant, id));
  }

  private async loadReport(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ReportRow> {
    const { rows } = await tx.execute<ReportRow>(sql`
      ${REPORT_SELECT}
      where r.id = ${id} and ${KINDS_SQL} and r.created_by = ${tenant.userId}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Relatório não encontrado.');
    return rows[0];
  }

  /** Instrumento visível; quem prepara o instrumento daquele tipo gera a minuta. */
  private async instrumentTarget(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<DraftTarget> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<{
      contract_id: string;
      contract_number: string;
      kind: InstrumentKind;
      number: number;
    }>(sql`
      select i.contract_id, c.number as contract_number, i.kind, i.number
      from contracts.contract_instruments i
      join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
      where i.id = ${id} and c.deleted_at is null and ${v.where}`);
    const i = rows[0];
    if (!i) throw new ProblemException('notFound', 'Instrumento não encontrado.');
    if (i.kind === 'registro') {
      throw new ProblemException('invalidState', 'Registro sem instrumento não tem minuta.');
    }
    const perms = await this.access.permissions(tx, tenant);
    if (!perms.has(KIND_PERMISSION[i.kind])) {
      throw new ProblemException('permissionDenied', undefined, {
        permission: KIND_PERMISSION[i.kind],
      });
    }
    return {
      contractId: i.contract_id,
      kind: i.kind,
      label: `${instrumentTitle(i.kind, i.number)} ao contrato ${i.contract_number}`,
      instrumentId: id,
      changeId: null,
    };
  }

  /** Pedido visível; quem instrui, se manifesta ou decide gera minutas do pedido. */
  private async changeTarget(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    kind: ChangeTemplateKind | null,
    templateId: string | null | undefined,
  ): Promise<DraftTarget> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<{
      contract_id: string;
      contract_number: string;
      code: string;
      track: ChangeTrack;
    }>(sql`
      select ch.contract_id, c.number as contract_number, ch.number || '/' || ch.year as code,
        ch.track
      from contracts.contract_changes ch
      join contracts.contracts c on c.tenant_id = ch.tenant_id and c.id = ch.contract_id
      where ch.id = ${id} and c.deleted_at is null and ${v.where}`);
    const ch = rows[0];
    if (!ch) throw new ProblemException('notFound', 'Pedido de alteração não encontrado.');
    const perms = await this.access.permissions(tx, tenant);
    if (
      !perms.has(TRACK_PERMISSION[ch.track]) &&
      !perms.has(CHANGE_REVIEW) &&
      !perms.has(CHANGE_DECIDE)
    ) {
      throw new ProblemException('permissionDenied', undefined, { permission: CHANGE_REVIEW });
    }
    let docKind = kind;
    if (!docKind && templateId) docKind = (await this.loadTemplate(tx, templateId)).kind;
    if (!docKind) fieldError('kind', 'escolha o tipo de documento');
    return {
      contractId: ch.contract_id,
      kind: docKind,
      label: `${CHANGE_TEMPLATE_KINDS[docKind]} do pedido ${ch.code} (contrato ${ch.contract_number})`,
      instrumentId: null,
      changeId: id,
    };
  }

  private async scope(
    tx: Transaction,
    tenant: TenantRequestContext,
    body: ChangeReportRequestInput,
  ): Promise<{ title: string; contractIds: string[] | null }> {
    const v = await this.access.visibility(tx, tenant);
    let title: string = CHANGE_REPORT_KINDS[body.kind];
    if (body.contractId) {
      const c = await this.access.findVisible(tx, tenant, body.contractId);
      title += ` (contrato ${c.number})`;
    }
    if (body.organizationId) {
      const { rows } = await tx.execute(sql`
        select 1 from core.organizations where id = ${body.organizationId}`);
      if (!rows[0]) fieldError('organizationId', 'entidade não encontrada');
    }
    if (v.scope === 'all') return { title, contractIds: null };
    const { rows } = await tx.execute<{ id: string }>(sql`
      select c.id from contracts.contracts c where c.deleted_at is null and ${v.where}`);
    return { title, contractIds: rows.map((r) => r.id) };
  }
}
