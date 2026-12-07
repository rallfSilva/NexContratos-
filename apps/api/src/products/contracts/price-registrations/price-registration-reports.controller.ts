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
  PR_REPORT_KINDS,
  VERIFICATION_CODE_PATTERN,
  prReportListQuerySchema,
  prReportRequestSchema,
  type PrReportKind,
  type PrReportRequestInput,
  type PrReportSummary,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { PR_REPORT_NOTICE, buildPriceRegistrationReport } from '@nexmind/database/reports';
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
import { iso } from '../inspection/record-history';
import { REPORT_REQUESTED_EVENT, newVerificationCode } from '../inspection/reports.controller';
import { PR_EXPORT, PR_READ, PR_VALUE_READ, PriceRegistrationAccess } from './shared';

interface Row extends Record<string, unknown> {
  id: string;
  kind: PrReportKind;
  title: string;
  status: 'pendente' | 'emitido' | 'falhou';
  status_reason: string | null;
  period_start: string | null;
  period_end: string | null;
  filters: {
    priceRegistrationId?: string | null;
    organizationId?: string | null;
    status?: string | null;
    includeValues?: boolean;
  };
  verification_code: string;
  requested_by: string | null;
  created_at: Date;
  issued_at: Date | null;
  file_id: string | null;
  size_bytes: string | null;
}

const SELECT = sql`
  select r.id, r.kind, r.title, r.status, r.status_reason, r.period_start::text as period_start,
    r.period_end::text as period_end, r.filters, r.verification_code,
    u.full_name as requested_by, r.created_at, r.issued_at, r.file_id, f.size_bytes
  from contracts.report_issuances r
  left join core.files f on f.tenant_id = r.tenant_id and f.id = r.file_id
  left join core.users u on u.id = r.created_by`;

const KIND = sql`r.kind like 'atas\\_%'`;

const toSummary = (r: Row): PrReportSummary => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  status: r.status,
  statusReason: r.status_reason,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  filters: {
    priceRegistrationId: r.filters.priceRegistrationId ?? null,
    organizationId: r.filters.organizationId ?? null,
    status: r.filters.status ?? null,
    includeValues: r.filters.includeValues === true,
  },
  verificationCode: r.verification_code,
  requestedBy: r.requested_by,
  createdAt: iso(r.created_at)!,
  issuedAt: iso(r.issued_at),
  sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
});

interface Scope {
  title: string;
  registrationIds: string[] | null;
  includeValues: boolean;
}

/**
 * Relatórios das atas (fase 08, entrega 5): o PDF sai do worker, com código de verificação, na
 * esteira dos demais relatórios; a planilha XLSX sai na hora, com os mesmos dados
 * (`@nexmind/database/reports`). Respeitam o alcance de quem pede, e os valores só aparecem para
 * quem tem `contracts:price_registration:value_read`.
 */
@ApiTags('Atas de registro de preços')
@Controller({ version: '1' })
@RequireModule('contracts.price_registration')
export class PriceRegistrationReportsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PriceRegistrationAccess,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly files: FilesService,
  ) {}

  @Get('price-registration-reports')
  @RequirePermission(PR_EXPORT)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: PrReportSummary[] }> {
    const q = parseQuery(prReportListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where: SQL[] = [KIND, sql`r.created_by = ${tenant.userId}`];
      if (q.kind) where.push(sql`r.kind = ${q.kind}`);
      const { rows } = await tx.execute<Row>(sql`
        ${SELECT} where ${sql.join(where, sql` and `)}
        order by r.created_at desc limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  /** Confere um código de verificação de relatório das atas do órgão. */
  @Get('price-registration-reports/verify/:code')
  @RequirePermission(PR_READ)
  verify(@CurrentTenant() tenant: TenantRequestContext, @Param('code') rawCode: string) {
    const code = rawCode.trim().toUpperCase();
    if (!VERIFICATION_CODE_PATTERN.test(code)) fieldError('code', 'código em formato inválido');
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        ${SELECT} where r.verification_code = ${code} and r.status = 'emitido' and ${KIND}`);
      const r = rows[0];
      if (!r) return { valid: false, report: null };
      await this.audit.record(tx, tenant, {
        action: 'pr_report.verified',
        entityType: 'inspection_report',
        entityId: r.id,
      });
      return { valid: true, report: toSummary(r) };
    });
  }

  @Get('price-registration-reports/:id')
  @RequirePermission(PR_EXPORT)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PrReportSummary> {
    return this.tenantDb.run(tenant, async (tx) => toSummary(await this.load(tx, tenant, id)));
  }

  /** Pede o PDF; fica pronto em instantes (situação "emitido"). */
  @Post('price-registration-reports')
  @AllowWhenReadOnly()
  @RequirePermission(PR_EXPORT)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PrReportSummary> {
    const body = parseBody(prReportRequestSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.scope(tx, tenant, body);
      const serie = createHash('sha256')
        .update(
          JSON.stringify([
            tenant.userId,
            body.kind,
            body.priceRegistrationId ?? null,
            body.organizationId ?? null,
            body.status ?? null,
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
        priceRegistrationId: body.priceRegistrationId ?? null,
        organizationId: body.organizationId ?? null,
        status: body.status ?? null,
        registrationIds: scope.registrationIds,
        includeValues: scope.includeValues,
      };
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.report_issuances (tenant_id, kind, title, period_start, period_end,
          filters, verification_code, created_by, updated_by)
        values (${tenant.tenantId}, ${body.kind}, ${scope.title}, ${body.periodStart ?? null},
          ${body.periodEnd ?? null}, ${JSON.stringify(filters)}::jsonb, ${newVerificationCode()},
          ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.outbox.publish(tx, tenant, REPORT_REQUESTED_EVENT, { reportId: id });
      await this.audit.record(tx, tenant, {
        action: 'pr_report.requested',
        entityType: 'inspection_report',
        entityId: id,
        after: body,
      });
      return toSummary(await this.load(tx, tenant, id));
    });
  }

  /** Planilha XLSX com os mesmos dados do PDF, gerada na hora. */
  @Get('price-registration-reports-xlsx')
  @RequirePermission(PR_EXPORT)
  async xlsx(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const body = parseQuery(prReportRequestSchema, raw);
    const { buffer, name } = await this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.scope(tx, tenant, body);
      const run = async <T>(text: string, params: unknown[]): Promise<T[]> => {
        const parts = text.split(/\$(\d+)/);
        const chunks: SQL[] = parts.map((p, i) =>
          i % 2 === 0 ? sql.raw(p) : sql`${toParam(params[Number(p) - 1])}`,
        );
        return (await tx.execute(sql.join(chunks, sql``))).rows as T[];
      };
      const data = await buildPriceRegistrationReport(run, {
        kind: body.kind,
        priceRegistrationId: body.priceRegistrationId ?? null,
        organizationId: body.organizationId ?? null,
        status: body.status ?? null,
        periodStart: body.periodStart ?? null,
        periodEnd: body.periodEnd ?? null,
        registrationIds: scope.registrationIds,
        includeValues: scope.includeValues,
      });
      const { rows: who } = await tx.execute<{ name: string; now: string }>(sql`
        select full_name as name,
          to_char(now() at time zone coalesce(
            (select timezone from core.tenants where id = ${tenant.tenantId}), 'America/Sao_Paulo'),
            'DD/MM/YYYY HH24:MI') as now
        from core.users where id = ${tenant.userId}`);
      const sheets: XlsxSheet[] = [
        {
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
            [PR_REPORT_NOTICE],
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
        action: 'pr_report.exported',
        entityType: 'pr_report',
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

  @Get('price-registration-reports/:id/file')
  @RequirePermission(PR_EXPORT)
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
        action: 'pr_report.downloaded',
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

  /** Confere o alvo e devolve o título, as atas visíveis e se quem pede lê valores. */
  private async scope(
    tx: Transaction,
    tenant: TenantRequestContext,
    body: PrReportRequestInput,
  ): Promise<Scope> {
    let title: string = PR_REPORT_KINDS[body.kind];
    if (body.priceRegistrationId) {
      const pr = await this.access.findVisible(tx, tenant, body.priceRegistrationId);
      title += ` (ata ${pr.number}/${pr.year})`;
    }
    if (body.organizationId) {
      const { rows } = await tx.execute(sql`
        select 1 from core.organizations where id = ${body.organizationId}`);
      if (!rows[0]) fieldError('organizationId', 'entidade não encontrada');
    }
    const perms = await this.access.permissions(tx, tenant);
    const where = await this.access.visibility(tx, tenant);
    const includeValues = perms.has(PR_VALUE_READ);
    if (await this.access.readsAll(tx, tenant)) {
      return { title, registrationIds: null, includeValues };
    }
    const { rows } = await tx.execute<{ id: string }>(sql`
      select pr.id from contracts.price_registrations pr where pr.deleted_at is null and ${where}`);
    return { title, registrationIds: rows.map((r) => r.id), includeValues };
  }

  private async load(tx: Transaction, tenant: TenantRequestContext, id: string): Promise<Row> {
    const { rows } = await tx.execute<Row>(sql`
      ${SELECT} where r.id = ${id} and ${KIND} and r.created_by = ${tenant.userId}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Relatório não encontrado.');
    return rows[0];
  }
}

/** Parâmetro do relatório para o driver: listas viram array do Postgres. */
function toParam(v: unknown): string | number | boolean | null {
  if (Array.isArray(v)) return `{${v.join(',')}}`;
  return (v ?? null) as string | number | boolean | null;
}
