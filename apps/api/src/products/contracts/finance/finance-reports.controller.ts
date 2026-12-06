import { createHash } from 'node:crypto';
import { ApiTags } from '@nestjs/swagger';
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
} from '@nestjs/common';
import {
  FINANCE_REPORT_KINDS,
  VERIFICATION_CODE_PATTERN,
  financeReportListQuerySchema,
  financeReportRequestSchema,
  type FinanceReportKind,
  type FinanceReportRequestInput,
  type FinanceReportSummary,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { FINANCE_REPORT_NOTICE, buildFinanceReport } from '@nexmind/database/reports';
import type { Response } from 'express';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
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
import { FINANCE_READ } from './shared';

const REPORT = 'contracts:finance:report';

interface Row extends Record<string, unknown> {
  id: string;
  kind: FinanceReportKind;
  title: string;
  status: 'pendente' | 'emitido' | 'falhou';
  status_reason: string | null;
  contract_id: string | null;
  contract_number: string | null;
  period_start: string | null;
  period_end: string | null;
  filters: { organizationId?: string | null; year?: number | null };
  verification_code: string;
  requested_by: string | null;
  created_at: Date;
  issued_at: Date | null;
  file_id: string | null;
  size_bytes: string | null;
}

const SELECT = sql`
  select r.id, r.kind, r.title, r.status, r.status_reason, r.contract_id,
    c.number as contract_number, r.period_start::text as period_start,
    r.period_end::text as period_end, r.filters, r.verification_code,
    u.full_name as requested_by, r.created_at, r.issued_at, r.file_id, f.size_bytes
  from contracts.report_issuances r
  left join contracts.contracts c on c.tenant_id = r.tenant_id and c.id = r.contract_id
  left join core.files f on f.tenant_id = r.tenant_id and f.id = r.file_id
  left join core.users u on u.id = r.created_by`;

const toSummary = (r: Row): FinanceReportSummary => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  status: r.status,
  statusReason: r.status_reason,
  contract:
    r.contract_id && r.contract_number ? { id: r.contract_id, number: r.contract_number } : null,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  filters: { organizationId: r.filters.organizationId ?? null, year: r.filters.year ?? null },
  verificationCode: r.verification_code,
  requestedBy: r.requested_by,
  createdAt: iso(r.created_at)!,
  issuedAt: iso(r.issued_at),
  sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
});

/**
 * Relatórios financeiros (fase 06, entrega 6). O PDF é gerado pelo worker, com código de
 * verificação, na mesma esteira dos relatórios da fiscalização; a planilha XLSX sai na hora, com
 * os mesmos dados (`@nexmind/database/reports`). Ambos respeitam o alcance de quem pede.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class FinanceReportsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ContractAccess,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly files: FilesService,
  ) {}

  @Get('finance/reports')
  @RequirePermission(REPORT)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: FinanceReportSummary[] }> {
    const q = parseQuery(financeReportListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where: SQL[] = [
        sql`r.kind like 'financeiro\\_%'`,
        sql`r.created_by = ${tenant.userId}`,
      ];
      if (q.kind) where.push(sql`r.kind = ${q.kind}`);
      if (q.contractId) where.push(sql`r.contract_id = ${q.contractId}`);
      const { rows } = await tx.execute<Row>(sql`
        ${SELECT} where ${sql.join(where, sql` and `)}
        order by r.created_at desc limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  /** Confere um código de verificação de relatório financeiro do órgão. */
  @Get('finance/reports/verify/:code')
  @RequirePermission(FINANCE_READ)
  verify(@CurrentTenant() tenant: TenantRequestContext, @Param('code') rawCode: string) {
    const code = rawCode.trim().toUpperCase();
    if (!VERIFICATION_CODE_PATTERN.test(code)) fieldError('code', 'código em formato inválido');
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        ${SELECT}
        where r.verification_code = ${code} and r.status = 'emitido'
          and r.kind like 'financeiro\\_%'`);
      const r = rows[0];
      if (!r) return { valid: false, report: null };
      await this.audit.record(tx, tenant, {
        action: 'finance_report.verified',
        entityType: 'inspection_report',
        entityId: r.id,
      });
      return { valid: true, report: toSummary(r) };
    });
  }

  @Get('finance/reports/:id')
  @RequirePermission(REPORT)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FinanceReportSummary> {
    return this.tenantDb.run(tenant, async (tx) => toSummary(await this.load(tx, tenant, id)));
  }

  /** Pede o PDF; fica pronto em instantes (situação "emitido"). */
  @Post('finance/reports')
  @RequirePermission(REPORT)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<FinanceReportSummary> {
    const body = parseBody(financeReportRequestSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.scope(tx, tenant, body);
      const serie = createHash('sha256')
        .update(
          JSON.stringify([
            tenant.userId,
            body.kind,
            body.contractId ?? null,
            body.organizationId ?? null,
            body.year ?? null,
            body.periodStart ?? null,
            body.periodEnd ?? null,
          ]),
        )
        .digest('hex')
        .slice(0, 32);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${serie}))`);
      const { rows: pending } = await tx.execute<{ id: string }>(sql`
        select id from contracts.report_issuances
        where filters->>'serie' = ${serie} and status = 'pendente' limit 1`);
      if (pending[0]) return toSummary(await this.load(tx, tenant, pending[0].id));
      const filters = {
        serie,
        organizationId: body.organizationId ?? null,
        year: body.year ?? null,
        contractIds: scope.contractIds,
      };
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.report_issuances (tenant_id, kind, title, contract_id,
          period_start, period_end, filters, verification_code, created_by, updated_by)
        values (${tenant.tenantId}, ${body.kind}, ${scope.title}, ${body.contractId ?? null},
          ${body.periodStart ?? null}, ${body.periodEnd ?? null}, ${JSON.stringify(filters)}::jsonb,
          ${newVerificationCode()}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.outbox.publish(tx, tenant, REPORT_REQUESTED_EVENT, { reportId: id });
      await this.audit.record(tx, tenant, {
        action: 'finance_report.requested',
        entityType: 'inspection_report',
        entityId: id,
        after: body,
      });
      return toSummary(await this.load(tx, tenant, id));
    });
  }

  /** Planilha XLSX com os mesmos dados do PDF, gerada na hora. */
  @Get('finance/reports-xlsx')
  @RequirePermission(REPORT)
  async xlsx(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const body = parseQuery(financeReportRequestSchema, raw);
    const { buffer, name } = await this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.scope(tx, tenant, body);
      const run = async <T>(text: string, params: unknown[]): Promise<T[]> => {
        const parts = text.split(/\$(\d+)/);
        const chunks: SQL[] = parts.map((p, i) =>
          i % 2 === 0 ? sql.raw(p) : sql`${params[Number(p) - 1] as string | number | null}`,
        );
        return (await tx.execute(sql.join(chunks, sql``))).rows as T[];
      };
      const data = await buildFinanceReport(run, {
        kind: body.kind,
        contractId: body.contractId ?? null,
        organizationId: body.organizationId ?? null,
        year: body.year ?? null,
        periodStart: body.periodStart ?? null,
        periodEnd: body.periodEnd ?? null,
        contractIds: scope.contractIds,
      });
      const { rows: who } = await tx.execute<{ name: string; now: string }>(sql`
        select full_name as name,
          to_char(now() at time zone coalesce(
            (select timezone from core.tenants where id = ${tenant.tenantId}), 'America/Sao_Paulo'),
            'DD/MM/YYYY HH24:MI') as now
        from core.users where id = ${tenant.userId}`);
      const summary: XlsxSheet = {
        name: 'Resumo',
        headerRows: [0],
        widths: [36, 80],
        rows: [
          [scope.title],
          [],
          ...data.facts.map(([k, v]): XlsxCell[] => [k, v]),
          ['Gerado em', who[0]?.now ?? ''],
          ['Responsável', who[0]?.name ?? ''],
          [],
          [FINANCE_REPORT_NOTICE],
        ],
      };
      const sheets: XlsxSheet[] = [
        summary,
        ...data.sections.map((s) => ({
          name: s.title,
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
        action: 'finance_report.exported',
        entityType: 'finance_report',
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

  @Get('finance/reports/:id/file')
  @RequirePermission(REPORT)
  async download(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const r = await this.load(tx, tenant, id);
      if (r.status !== 'emitido' || !r.file_id) {
        throw new ProblemException(
          'invalidState',
          r.status === 'pendente'
            ? 'O relatório ainda está sendo gerado. Tente de novo em instantes.'
            : 'A geração deste relatório falhou; peça uma nova emissão.',
        );
      }
      const opened = await this.files.open(tx, r.file_id);
      await this.audit.record(tx, tenant, {
        action: 'finance_report.downloaded',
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

  /** Confere o alvo e devolve o título e os contratos visíveis a quem pede. */
  private async scope(
    tx: Transaction,
    tenant: TenantRequestContext,
    body: FinanceReportRequestInput,
  ): Promise<{ title: string; contractIds: string[] | null }> {
    const v = await this.access.visibility(tx, tenant);
    let title: string = FINANCE_REPORT_KINDS[body.kind];
    if (body.contractId) {
      const c = await this.access.findVisible(tx, tenant, body.contractId);
      title += ` (contrato ${c.number})`;
    }
    if (body.organizationId) {
      const { rows } = await tx.execute(sql`
        select 1 from core.organizations where id = ${body.organizationId}`);
      if (!rows[0]) fieldError('organizationId', 'entidade não encontrada');
    }
    if (body.year) title += ` · exercício ${body.year}`;
    if (v.scope === 'all') return { title, contractIds: null };
    const { rows } = await tx.execute<{ id: string }>(sql`
      select c.id from contracts.contracts c where c.deleted_at is null and ${v.where}`);
    return { title, contractIds: rows.map((r) => r.id) };
  }

  private async load(tx: Transaction, tenant: TenantRequestContext, id: string): Promise<Row> {
    const { rows } = await tx.execute<Row>(sql`
      ${SELECT}
      where r.id = ${id} and r.kind like 'financeiro\\_%' and r.created_by = ${tenant.userId}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Relatório não encontrado.');
    return rows[0];
  }
}
