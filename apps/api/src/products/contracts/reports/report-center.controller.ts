import { createHash } from 'node:crypto';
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
import { ApiTags } from '@nestjs/swagger';
import {
  CENTER_REPORT_KINDS,
  CENTER_REPORTS_WITH_CONTRACT,
  type CenterReportKind,
  REPORT_CATEGORIES,
  type ReportCatalog,
  type ReportCatalogEntry,
  type ReportCategory,
  type ReportCenterRequestInput,
  type ReportIssuance,
  VERIFICATION_CODE_PATTERN,
  reportCenterRequestSchema,
  reportExportQuerySchema,
  reportIssuanceListQuerySchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import {
  CHANGE_REPORT_KINDS,
  FINANCE_REPORT_KINDS,
  GENERAL_REPORT_NOTICE,
  type GeneralReportRequest,
  PR_REPORT_KINDS,
  ScopeTooLargeError,
  buildGeneralReport,
  computeReportScope,
} from '@nexmind/database/reports';
import type { Response } from 'express';
import { type CsvCell, buildCsv } from '../../../common/csv';
import { RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { type XlsxCell, type XlsxSheet, buildXlsx } from '../../../common/xlsx';
import { AccessService } from '../../../core/access/access.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { DOCUMENT_READ } from '../documents/document-access.service';
import { FINANCE_READ } from '../finance/shared';
import { iso } from '../inspection/record-history';
import { REPORT_REQUESTED_EVENT, newVerificationCode } from '../inspection/reports.controller';
import { WORKFLOW_READ } from '../workflows/workflow-engine.service';

export const REPORT_READ = 'contracts:report:read';
const AUDIT_READ = 'core:audit:read';
const INSPECTION_READ = 'contracts:inspection:read';

interface Requirement {
  module: string;
  permission: string;
}

/** Módulo e permissão de leitura da área, por relatório novo da central. */
const CENTER_REQUIREMENTS: Record<CenterReportKind, Requirement> = Object.fromEntries(
  (Object.keys(CENTER_REPORT_KINDS) as CenterReportKind[]).map((kind) => {
    const group = kind.split('_')[0];
    const req: Requirement =
      kind === 'execucao_medicoes'
        ? { module: 'contracts.inspection', permission: INSPECTION_READ }
        : group === 'execucao'
          ? { module: 'contracts.finance', permission: FINANCE_READ }
          : group === 'documentos'
            ? { module: 'contracts.documents', permission: DOCUMENT_READ }
            : group === 'tarefas'
              ? { module: 'contracts.workflows', permission: WORKFLOW_READ }
              : { module: 'contracts.core', permission: 'contracts:contract:read' };
    return [kind, req];
  }),
) as Record<CenterReportKind, Requirement>;

const INSPECTION_KINDS: Record<string, string> = {
  inspecao: 'Relatório de inspeção',
  ocorrencia: 'Relatório de ocorrência',
  providencias: 'Providências',
  fotografico: 'Relatório fotográfico',
  consolidado: 'Relatório consolidado da fiscalização',
};

/** Relatórios que já existiam: emitidos pelas rotas e telas das suas áreas. */
const LEGACY: (Omit<ReportCatalogEntry, 'available'> & Requirement)[] = [
  ...Object.entries(FINANCE_REPORT_KINDS).map(([kind, title]) => ({
    kind,
    title,
    category: 'execucao' as const,
    formats: ['pdf', 'xlsx'] as ReportCatalogEntry['formats'],
    requiresContract: kind === 'financeiro_contrato',
    endpoint: '/v1/finance/reports',
    href: '/financeiro/relatorios',
    module: 'contracts.finance',
    permission: 'contracts:finance:report',
  })),
  ...Object.entries(INSPECTION_KINDS).map(([kind, title]) => ({
    kind,
    title,
    category: 'fiscalizacao' as const,
    formats: ['pdf'] as ReportCatalogEntry['formats'],
    requiresContract: true,
    endpoint: '/v1/inspection-reports',
    href: '/fiscalizacao/relatorios',
    module: 'contracts.inspection',
    permission: 'contracts:inspection_report:issue',
  })),
  ...Object.entries(CHANGE_REPORT_KINDS).map(([kind, title]) => ({
    kind,
    title,
    category: 'alteracoes' as const,
    formats: ['pdf', 'xlsx'] as ReportCatalogEntry['formats'],
    requiresContract: kind === 'alteracoes_contrato',
    endpoint: '/v1/change-reports',
    href: '/contratos/alteracoes/relatorios',
    module: 'contracts.amendments',
    permission: 'contracts:contract:export',
  })),
  {
    kind: 'minuta_documento',
    title: 'Minuta de documento a partir do modelo',
    category: 'alteracoes',
    formats: ['pdf'],
    requiresContract: true,
    endpoint: '/v1/contract-changes/:id/draft',
    href: '/contratos/alteracoes',
    module: 'contracts.amendments',
    permission: 'contracts:change:read',
  },
  ...Object.entries(PR_REPORT_KINDS).map(([kind, title]) => ({
    kind,
    title,
    category: 'atas' as const,
    formats: ['pdf', 'xlsx'] as ReportCatalogEntry['formats'],
    requiresContract: false,
    endpoint: '/v1/price-registration-reports',
    href: '/atas/relatorios',
    module: 'contracts.price_registration',
    permission: 'contracts:price_registration:export',
  })),
];

const categoryOf = (kind: string): ReportCategory | null => {
  if (kind in CENTER_REPORT_KINDS) return kind.split('_')[0] as ReportCategory;
  return LEGACY.find((l) => l.kind === kind)?.category ?? null;
};

interface IssuanceRow extends Record<string, unknown> {
  id: string;
  kind: string;
  title: string;
  status: ReportIssuance['status'];
  status_reason: string | null;
  contract_id: string | null;
  contract_number: string | null;
  period_start: string | null;
  period_end: string | null;
  filters: Record<string, unknown>;
  verification_code: string;
  created_by: string | null;
  requested_by: string | null;
  created_at: Date;
  issued_at: Date | null;
  file_id: string | null;
  size_bytes: string | null;
}

const SELECT = sql`
  select r.id, r.kind, r.title, r.status, r.status_reason, r.contract_id,
    c.number as contract_number, r.period_start::text as period_start,
    r.period_end::text as period_end, r.filters, r.verification_code, r.created_by,
    u.full_name as requested_by, r.created_at, r.issued_at, r.file_id, f.size_bytes
  from contracts.report_issuances r
  left join contracts.contracts c on c.tenant_id = r.tenant_id and c.id = r.contract_id
  left join core.files f on f.tenant_id = r.tenant_id and f.id = r.file_id
  left join core.users u on u.id = r.created_by`;

/** Executa SQL de texto com parâmetros posicionais ($1, $2...) dentro da transação do órgão. */
export const sqlRunner =
  (tx: Transaction) =>
  async <T>(text: string, params: unknown[]): Promise<T[]> => {
    const parts = text.split(/\$(\d+)/);
    const chunks: SQL[] = parts.map((p, i) =>
      i % 2 === 0 ? sql.raw(p) : sql`${params[Number(p) - 1] as string | number | null}`,
    );
    return (await tx.execute(sql.join(chunks, sql``))).rows as T[];
  };

const slugOf = (title: string) =>
  title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 80);

/**
 * Central de relatórios (fase 10, §11): catálogo por categoria, emissão dos relatórios novos em
 * PDF (worker, código de verificação), XLSX e CSV na hora, e o histórico de emissões de todas as
 * áreas (`report_issuances`). Cada relatório exige a leitura da própria área e respeita o
 * alcance de quem pede, congelado na emissão para o worker.
 */
@ApiTags('Relatórios')
@Controller({ version: '1' })
export class ReportCenterController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly contracts: ContractAccess,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly files: FilesService,
  ) {}

  @Get('reports/catalog')
  @RequirePermission(REPORT_READ)
  catalog(@CurrentTenant() tenant: TenantRequestContext): Promise<ReportCatalog> {
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      const modules = await this.enabledModules(tx);
      const can = (r: Requirement) =>
        modules.has(r.module) &&
        (perms.has(r.permission) ||
          (r.permission === 'contracts:contract:read' &&
            perms.has('contracts:contract:read_assigned')));
      const entries: ReportCatalogEntry[] = [
        ...(Object.entries(CENTER_REPORT_KINDS) as [CenterReportKind, string][]).map(
          ([kind, title]) => ({
            kind,
            title,
            category: kind.split('_')[0] as ReportCategory,
            formats: ['pdf', 'xlsx', 'csv'] as ReportCatalogEntry['formats'],
            requiresContract: CENTER_REPORTS_WITH_CONTRACT.includes(kind),
            available: can(CENTER_REQUIREMENTS[kind]),
            endpoint: '/v1/reports',
            href: null,
          }),
        ),
        ...LEGACY.map(({ module, permission, ...e }) => ({
          ...e,
          available: can({ module, permission }),
        })),
      ];
      return {
        categories: (Object.entries(REPORT_CATEGORIES) as [ReportCategory, string][]).map(
          ([code, title]) => ({ code, title, items: entries.filter((e) => e.category === code) }),
        ),
      };
    });
  }

  /** Pede o PDF de um relatório da central; fica pronto em instantes (situação "emitido"). */
  @Post('reports')
  @RequirePermission(REPORT_READ)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<ReportIssuance> {
    const body = parseBody(reportCenterRequestSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.scope(tx, tenant, body);
      const serie = createHash('sha256')
        .update(JSON.stringify([tenant.userId, body]))
        .digest('hex')
        .slice(0, 32);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${serie}))`);
      const { rows: pending } = await tx.execute<{ id: string }>(sql`
        select id from contracts.report_issuances
        where filters->>'serie' = ${serie} and status = 'pendente' limit 1`);
      if (pending[0]) return this.toIssuance(await this.load(tx, tenant, pending[0].id), tenant);
      const filters = {
        serie,
        organizationId: body.organizationId ?? null,
        days: body.days ?? null,
        contractIds: scope.request.contractIds ?? null,
        documentIds: scope.request.documentIds ?? null,
        instanceIds: scope.request.instanceIds ?? null,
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
        action: 'report.requested',
        entityType: 'report_issuance',
        entityId: id,
        after: body,
      });
      return this.toIssuance(await this.load(tx, tenant, id), tenant);
    });
  }

  /** XLSX ou CSV na hora, com os mesmos dados e o mesmo cabeçalho do PDF. */
  @Get('reports/export')
  @RequirePermission(REPORT_READ)
  async export(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const q = parseQuery(reportExportQuerySchema, raw);
    const { buffer, name } = await this.tenantDb.run(tenant, async (tx) => {
      const scope = await this.scope(tx, tenant, q);
      const data = await buildGeneralReport(sqlRunner(tx), scope.request);
      const { rows: head } = await tx.execute<{
        who: string;
        now: string;
        org: string | null;
        tenant: string;
      }>(sql`
        select u.full_name as who, t.name as tenant,
          (select legal_name from core.organizations where id = ${data.organizationId}) as org,
          to_char(now() at time zone coalesce(t.timezone, 'America/Sao_Paulo'), 'DD/MM/YYYY HH24:MI') as now
        from core.users u, core.tenants t where u.id = ${tenant.userId} and t.id = ${tenant.tenantId}`);
      const h = head[0]!;
      const header: [string, string][] = [
        ['Órgão', h.tenant],
        ...(h.org ? ([['Entidade', h.org]] as [string, string][]) : []),
        ['Relatório', scope.title],
        ...data.facts,
        ['Gerado em', h.now],
        ['Responsável', h.who],
      ];
      await this.audit.record(tx, tenant, {
        action: 'report.exported',
        entityType: 'report',
        after: { ...q },
      });
      const cell = (kind: string | undefined, v: string | number | null): XlsxCell => {
        if (v === null) return null;
        if (kind === 'money') return { money: String(v) };
        if (kind === 'date') return { date: String(v) };
        if (kind === 'number') return typeof v === 'number' ? v : String(v);
        return String(v);
      };
      if (q.format === 'csv') {
        const rows: CsvCell[][] = [...header.map(([k, v]) => [k, v])];
        for (const s of data.sections) {
          rows.push(
            [],
            [s.title],
            s.columns.map((c) => c.label),
          );
          for (const row of s.rows) rows.push(row.map((v, i) => cell(s.columns[i]?.kind, v)));
          if (s.rows.length === 0) rows.push([s.empty]);
        }
        rows.push([], [GENERAL_REPORT_NOTICE]);
        return { buffer: buildCsv(rows), name: `${slugOf(scope.title)}.csv` };
      }
      const sheets: XlsxSheet[] = [
        {
          name: 'Resumo',
          headerRows: [0],
          widths: [24, 80],
          rows: [...header.map(([k, v]): XlsxCell[] => [k, v]), [], [GENERAL_REPORT_NOTICE]],
        },
        ...data.sections.map((s) => ({
          name: s.title,
          headerRows: [0],
          widths: s.columns.map((c) => (c.kind === 'text' ? 30 : 16)),
          rows: [
            s.columns.map((c) => c.label),
            ...s.rows.map((row) => row.map((v, i) => cell(s.columns[i]?.kind, v))),
          ],
        })),
      ];
      return { buffer: buildXlsx(sheets), name: `${slugOf(scope.title)}.xlsx` };
    });
    res.setHeader(
      'content-type',
      q.format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('content-disposition', `attachment; filename="${name}"`);
    res.setHeader('x-content-type-options', 'nosniff');
    return new StreamableFile(buffer);
  }

  /** Histórico de emissões de todas as áreas: as próprias, ou todas com leitura da auditoria. */
  @Get('reports/issuances')
  @RequirePermission(REPORT_READ)
  issuances(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: ReportIssuance[]; total: number; page: number; pageSize: number }> {
    const q = parseQuery(reportIssuanceListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where: SQL[] = [];
      if (q.scope === 'todas') {
        const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
        if (!perms.has(AUDIT_READ)) {
          throw new ProblemException('permissionDenied', undefined, { permission: AUDIT_READ });
        }
      } else {
        where.push(sql`r.created_by = ${tenant.userId}`);
      }
      if (q.kind) where.push(sql`r.kind = ${q.kind}`);
      if (q.status) where.push(sql`r.status = ${q.status}`);
      const cond = where.length ? sql.join(where, sql` and `) : sql`true`;
      const { rows } = await tx.execute<IssuanceRow & { total: number }>(sql`
        select x.*, count(*) over ()::int as total from (${SELECT} where ${cond}) x
        order by x.created_at desc
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      return {
        items: rows.map((r) => this.toIssuance(r, tenant)),
        total: rows[0]?.total ?? 0,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  /** Confere um código de verificação de qualquer relatório emitido pelo órgão. */
  @Get('reports/verify/:code')
  @RequirePermission(REPORT_READ)
  verify(@CurrentTenant() tenant: TenantRequestContext, @Param('code') rawCode: string) {
    const code = rawCode.trim().toUpperCase();
    if (!VERIFICATION_CODE_PATTERN.test(code)) fieldError('code', 'código em formato inválido');
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<IssuanceRow>(sql`
        ${SELECT} where r.verification_code = ${code} and r.status = 'emitido'`);
      const r = rows[0];
      if (!r) return { valid: false, report: null };
      await this.audit.record(tx, tenant, {
        action: 'report.verified',
        entityType: 'report_issuance',
        entityId: r.id,
      });
      // Confirma a emissão (título, data, código), sem expor filtros nem o arquivo.
      return {
        valid: true,
        report: {
          title: r.title,
          kind: r.kind,
          issuedAt: iso(r.issued_at),
          requestedBy: r.requested_by,
          verificationCode: r.verification_code,
        },
      };
    });
  }

  @Get('reports/issuances/:id')
  @RequirePermission(REPORT_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportIssuance> {
    return this.tenantDb.run(tenant, async (tx) =>
      this.toIssuance(await this.load(tx, tenant, id), tenant),
    );
  }

  /** Arquivo de um relatório da central pedido por quem baixa. */
  @Get('reports/issuances/:id/file')
  @RequirePermission(REPORT_READ)
  async download(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const r = await this.load(tx, tenant, id);
      if (!this.toIssuance(r, tenant).downloadable) {
        throw new ProblemException(
          'forbidden',
          'Baixe este relatório pela tela da área que o emitiu.',
        );
      }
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
        action: 'report.downloaded',
        entityType: 'report_issuance',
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

  // -------------------------------------------------------------------------------------------

  private async enabledModules(tx: Transaction): Promise<Set<string>> {
    const codes = [
      ...new Set([
        ...Object.values(CENTER_REQUIREMENTS).map((r) => r.module),
        ...LEGACY.map((l) => l.module),
      ]),
    ];
    const { rows } = await tx.execute<{ code: string; ok: boolean }>(sql`
      select m.code, core.module_enabled(m.code) as ok
      from unnest(string_to_array(${codes.join(',')}, ',')) as m(code)`);
    return new Set(rows.filter((r) => r.ok).map((r) => r.code));
  }

  /**
   * Confere módulo, permissão da área e alvo, e congela o alcance de quem pede (contratos,
   * documentos ou processos visíveis) para a mesma consulta no worker.
   */
  async scope(
    tx: Transaction,
    tenant: TenantRequestContext,
    body: ReportCenterRequestInput,
  ): Promise<{ title: string; request: GeneralReportRequest }> {
    const req = CENTER_REQUIREMENTS[body.kind];
    const modules = await this.enabledModules(tx);
    if (!modules.has(req.module)) {
      throw new ProblemException('moduleNotEnabled', undefined, { module: req.module });
    }
    const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
    const contractRead =
      perms.has('contracts:contract:read') || perms.has('contracts:contract:read_assigned');
    const allowed =
      req.permission === 'contracts:contract:read' ? contractRead : perms.has(req.permission);
    if (!allowed) {
      throw new ProblemException('permissionDenied', undefined, { permission: req.permission });
    }
    let title: string = CENTER_REPORT_KINDS[body.kind];
    if (body.contractId) {
      const c = await this.contracts.findVisible(tx, tenant, body.contractId);
      title += ` (contrato ${c.number})`;
    }
    if (body.organizationId) {
      const { rows } = await tx.execute(sql`
        select 1 from core.organizations where id = ${body.organizationId}`);
      if (!rows[0]) fieldError('organizationId', 'entidade não encontrada');
    }
    const request: GeneralReportRequest = {
      kind: body.kind,
      contractId: body.contractId ?? null,
      organizationId: body.organizationId ?? null,
      periodStart: body.periodStart ?? null,
      periodEnd: body.periodEnd ?? null,
      days: body.days ?? null,
      contractIds: null,
      documentIds: null,
      instanceIds: null,
    };
    const group = body.kind.split('_')[0];
    // Alcance congelado com a mesma montagem que o worker usa nos agendamentos.
    try {
      const scope = await computeReportScope(sqlRunner(tx), tenant.membershipId, {
        contracts: true,
        documents: group === 'documentos',
        instances: group === 'tarefas',
      });
      request.contractIds = scope.contractIds;
      request.documentIds = scope.documentIds;
      request.instanceIds = scope.instanceIds;
    } catch (err) {
      if (err instanceof ScopeTooLargeError) {
        throw new ProblemException(
          'invalidState',
          `Há ${err.what} demais no seu alcance para um só relatório. Filtre por entidade, contrato ou período.`,
        );
      }
      throw err;
    }
    return { title, request };
  }

  private async load(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<IssuanceRow> {
    const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
    const mine = perms.has(AUDIT_READ) ? sql`true` : sql`r.created_by = ${tenant.userId}`;
    const { rows } = await tx.execute<IssuanceRow>(sql`${SELECT} where r.id = ${id} and ${mine}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Relatório não encontrado.');
    return rows[0];
  }

  private toIssuance(r: IssuanceRow, tenant: TenantRequestContext): ReportIssuance {
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      category: categoryOf(r.kind),
      status: r.status,
      statusReason: r.status_reason,
      contract:
        r.contract_id && r.contract_number
          ? { id: r.contract_id, number: r.contract_number }
          : null,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      verificationCode: r.verification_code,
      requestedBy: r.requested_by,
      createdAt: iso(r.created_at)!,
      issuedAt: iso(r.issued_at),
      sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
      // O arquivo tem o alcance de quem pediu: só ele baixa pela central.
      downloadable: r.kind in CENTER_REPORT_KINDS && r.created_by === tenant.userId,
    };
  }
}
