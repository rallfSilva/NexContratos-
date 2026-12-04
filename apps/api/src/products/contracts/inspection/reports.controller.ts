import { createHash, randomInt } from 'node:crypto';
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
  REPORT_KINDS,
  VERIFICATION_CODE_PATTERN,
  reportCreateSchema,
  reportListQuerySchema,
  type ReportCreateInput,
  type ReportKind,
  type ReportStatus,
  type ReportSummary,
  type ReportVerification,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { iso } from './record-history';

const READ = 'contracts:inspection_report:read';
const ISSUE = 'contracts:inspection_report:issue';

/** Evento que pede ao worker a geração do PDF. */
export const REPORT_REQUESTED_EVENT = 'contracts.report.requested';

/** Alfabeto do código de verificação (sem 0/O e 1/I, que se confundem ao digitar). */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newVerificationCode(): string {
  const groups = Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(''),
  );
  return groups.join('-');
}

interface ReportRow extends Record<string, unknown> {
  id: string;
  kind: ReportKind;
  title: string;
  status: ReportStatus;
  status_reason: string | null;
  contract_id: string | null;
  contract_number: string | null;
  inspection_id: string | null;
  occurrence_id: string | null;
  period_start: string | null;
  period_end: string | null;
  verification_code: string;
  supersedes_id: string | null;
  version: number;
  file_id: string | null;
  sha256: string | null;
  size_bytes: string | null;
  created_at: Date;
  requested_by: string;
  issued_at: Date | null;
}

const SELECT = sql`
  select r.id, r.kind, r.title, r.status, r.status_reason, r.contract_id,
    c.number as contract_number, r.inspection_id, r.occurrence_id,
    r.period_start::text as period_start, r.period_end::text as period_end,
    r.verification_code, r.supersedes_id, r.file_id, f.sha256, f.size_bytes, r.created_at,
    r.issued_at, u.full_name as requested_by,
    (select count(*)::int from contracts.inspection_reports s
      where s.filters->>'serie' = r.filters->>'serie' and s.created_at <= r.created_at) as version
  from contracts.inspection_reports r
  left join contracts.contracts c on c.tenant_id = r.tenant_id and c.id = r.contract_id
  left join core.files f on f.tenant_id = r.tenant_id and f.id = r.file_id
  left join core.users u on u.id = r.created_by`;

const toSummary = (r: ReportRow): ReportSummary => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  status: r.status,
  statusReason: r.status_reason,
  contract:
    r.contract_id && r.contract_number ? { id: r.contract_id, number: r.contract_number } : null,
  inspectionId: r.inspection_id,
  occurrenceId: r.occurrence_id,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  verificationCode: r.verification_code,
  supersedesId: r.supersedes_id,
  version: r.version,
  file:
    r.file_id && r.sha256
      ? { id: r.file_id, sha256: r.sha256, sizeBytes: Number(r.size_bytes) }
      : null,
  requestedAt: new Date(r.created_at).toISOString(),
  requestedBy: r.requested_by,
  issuedAt: iso(r.issued_at),
});

const br = (d: string) => d.split('-').reverse().join('/');

/**
 * Relatórios da fiscalização (fase 05). Pedir a emissão grava o pedido com o código de
 * verificação e o worker gera o PDF (HTML renderizado pelo Chromium) com o cabeçalho do órgão.
 * Emitir de novo o mesmo relatório (mesmo tipo, alvo, período e filtros) gera nova versão que
 * aponta a anterior. O código confere, dentro do órgão, se um PDF é autêntico e se há versão
 * mais nova. Os documentos dizem que não têm assinatura digital.
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class InspectionReportsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly outbox: OutboxService,
    private readonly files: FilesService,
  ) {}

  @Get('inspection-reports')
  @RequirePermission(READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: ReportSummary[] }> {
    const q = parseQuery(reportListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      // Os relatórios financeiros (fase 06) e os das alterações (fase 07) moram na mesma tabela,
      // mas têm rota própria.
      const where: SQL[] = [
        sql`c.deleted_at is null`,
        v.where,
        sql`r.kind in ('inspecao', 'ocorrencia', 'providencias', 'fotografico', 'consolidado')`,
      ];
      if (q.contractId) where.push(sql`r.contract_id = ${q.contractId}`);
      if (q.inspectionId) where.push(sql`r.inspection_id = ${q.inspectionId}`);
      if (q.occurrenceId) where.push(sql`r.occurrence_id = ${q.occurrenceId}`);
      if (q.kind) where.push(sql`r.kind = ${q.kind}`);
      const { rows } = await tx.execute<ReportRow>(sql`
        ${SELECT}
        where ${sql.join(where, sql` and `)}
        order by r.created_at desc
        limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  /** Confere um código de verificação (dentro do órgão de quem consulta). */
  @Get('inspection-reports/verify/:code')
  @RequirePermission(READ)
  verify(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('code') rawCode: string,
  ): Promise<ReportVerification> {
    const code = rawCode.trim().toUpperCase();
    if (!VERIFICATION_CODE_PATTERN.test(code)) fieldError('code', 'código em formato inválido');
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const { rows } = await tx.execute<ReportRow>(sql`
        ${SELECT}
        where r.verification_code = ${code} and r.status = 'emitido'
          and (c.id is null or (c.deleted_at is null and ${v.where}))`);
      const r = rows[0];
      if (!r) return { valid: false, report: null, superseded: false };
      const { rows: newer } = await tx.execute(sql`
        select 1 from contracts.inspection_reports where supersedes_id = ${r.id} limit 1`);
      await this.audit.record(tx, tenant, {
        action: 'inspection_report.verified',
        entityType: 'inspection_report',
        entityId: r.id,
      });
      return { valid: true, report: toSummary(r), superseded: newer.length > 0 };
    });
  }

  @Get('inspection-reports/:id')
  @RequirePermission(READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportSummary> {
    return this.tenantDb.run(tenant, async (tx) => toSummary(await this.load(tx, tenant, id)));
  }

  /** Pede a emissão; o PDF fica pronto em instantes (a situação passa a "emitido"). */
  @Post('inspection-reports')
  @RequirePermission(ISSUE)
  create(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(reportCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const target = await this.resolveTarget(tx, tenant, body);
      const serie = createHash('sha256')
        .update(
          JSON.stringify([
            body.kind,
            target.contractId,
            body.inspectionId ?? null,
            body.occurrenceId ?? null,
            body.periodStart ?? null,
            body.periodEnd ?? null,
            body.inspectorMembershipId ?? null,
            body.onlyNonConformities ?? false,
          ]),
        )
        .digest('hex')
        .slice(0, 32);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${serie}))`);
      const { rows: previous } = await tx.execute<{ id: string; status: ReportStatus }>(sql`
        select id, status from contracts.inspection_reports
        where filters->>'serie' = ${serie} and status <> 'falhou'
        order by created_at desc limit 1`);
      if (previous[0]?.status === 'pendente') {
        // Já há uma emissão em andamento do mesmo relatório: devolve a mesma.
        return toSummary(await this.load(tx, tenant, previous[0].id));
      }
      const filters = {
        serie,
        inspectorMembershipId: body.inspectorMembershipId ?? null,
        onlyNonConformities: body.onlyNonConformities ?? false,
      };
      // 32^16 combinações: a chance de repetir o código é desprezível (e o banco recusa).
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.inspection_reports (tenant_id, kind, title, contract_id,
          inspection_id, occurrence_id, period_start, period_end, filters, verification_code,
          supersedes_id, created_by, updated_by)
        values (${tenant.tenantId}, ${body.kind}, ${target.title}, ${target.contractId},
          ${body.inspectionId ?? null}, ${body.occurrenceId ?? null}, ${body.periodStart ?? null},
          ${body.periodEnd ?? null}, ${JSON.stringify(filters)}::jsonb, ${newVerificationCode()},
          ${previous[0]?.id ?? null}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.outbox.publish(tx, tenant, REPORT_REQUESTED_EVENT, { reportId: id });
      await this.audit.record(tx, tenant, {
        action: 'inspection_report.requested',
        entityType: 'inspection_report',
        entityId: id,
        after: body,
      });
      return toSummary(await this.load(tx, tenant, id));
    });
  }

  /** Baixa o PDF emitido (streaming); o download fica na auditoria. */
  @Get('inspection-reports/:id/file')
  @RequirePermission(READ)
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
        action: 'inspection_report.downloaded',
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

  /** Confere o alvo (visível a quem pede) e monta o título do relatório. */
  private async resolveTarget(
    tx: Transaction,
    tenant: TenantRequestContext,
    body: ReportCreateInput,
  ): Promise<{ contractId: string; title: string }> {
    const v = await this.access.visibility(tx, tenant);
    const kind = REPORT_KINDS[body.kind];
    const period =
      body.periodStart || body.periodEnd
        ? ` (${body.periodStart ? br(body.periodStart) : 'início'} a ${body.periodEnd ? br(body.periodEnd) : 'hoje'})`
        : '';
    if (body.inspectionId) {
      const { rows } = await tx.execute<{ contract_id: string; label: string; contract: string }>(
        sql`select i.contract_id, i.number || '/' || i.year as label, c.number as contract
            from contracts.inspections i
            join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
            where i.id = ${body.inspectionId} and c.deleted_at is null and ${v.where}`,
      );
      const r = rows[0];
      if (!r) throw new ProblemException('notFound', 'Inspeção não encontrada.');
      if (body.contractId && body.contractId !== r.contract_id) {
        fieldError('contractId', 'a inspeção é de outro contrato');
      }
      return {
        contractId: r.contract_id,
        title: `${kind} ${body.kind === 'inspecao' ? r.label : `da inspeção ${r.label}`} (contrato ${r.contract})`,
      };
    }
    if (body.occurrenceId) {
      const { rows } = await tx.execute<{ contract_id: string; label: string; contract: string }>(
        sql`select o.contract_id, o.number || '/' || o.year as label, c.number as contract
            from contracts.contract_occurrences o
            join contracts.contracts c on c.tenant_id = o.tenant_id and c.id = o.contract_id
            where o.id = ${body.occurrenceId} and c.deleted_at is null and ${v.where}`,
      );
      const r = rows[0];
      if (!r) throw new ProblemException('notFound', 'Ocorrência não encontrada.');
      return { contractId: r.contract_id, title: `${kind} ${r.label} (contrato ${r.contract})` };
    }
    const { rows } = await tx.execute<{ number: string }>(sql`
      select c.number from contracts.contracts c
      where c.id = ${body.contractId ?? null} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Contrato não encontrado.');
    if (body.inspectorMembershipId) {
      const { rows: m } = await tx.execute(sql`
        select 1 from core.memberships where id = ${body.inspectorMembershipId}`);
      if (!m[0]) fieldError('inspectorMembershipId', 'servidor não encontrado');
    }
    const label =
      body.kind === 'consolidado'
        ? `${kind} ${rows[0].number}`
        : `${kind} do contrato ${rows[0].number}`;
    return { contractId: body.contractId!, title: `${label}${period}` };
  }

  private async load(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<ReportRow>(sql`
      ${SELECT}
      where r.id = ${id} and (c.id is null or (c.deleted_at is null and ${v.where}))`);
    if (!rows[0]) throw new ProblemException('notFound', 'Relatório não encontrado.');
    return rows[0];
  }
}
