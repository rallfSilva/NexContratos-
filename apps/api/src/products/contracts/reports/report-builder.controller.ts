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
import { ApiTags } from '@nestjs/swagger';
import {
  type BuilderDatasetInfo,
  type BuilderPreview,
  type ReportDelivery,
  type ReportSchedule,
  type ReportScheduleRun,
  type ReportTemplate,
  builderDefinitionSchema,
  builderExportSchema,
  reportScheduleInputSchema,
  reportTemplateInputSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import {
  BUILDER_DATASETS,
  type BuilderDefinition,
  BuilderError,
  GENERAL_REPORT_NOTICE,
  OPERATORS_BY_TYPE,
  ReportAccessError,
  ScopeTooLargeError,
  allowedFields,
  builderAccess,
  builderSection,
  canReadArea,
  centerAccess,
  nextRunAt,
  runBuilder,
} from '@nexmind/database/reports';
import { reportToCsv, reportToXlsx } from '@nexmind/shared/spreadsheet';
import type { Response } from 'express';
import { z } from 'zod';
import {
  RequirePermission,
  AllowWhenReadOnly,
} from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AccessService } from '../../../core/access/access.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { iso } from '../inspection/record-history';
import { REPORT_READ, sqlRunner } from './report-center.controller';

const REPORT_BUILD = 'contracts:report:build';
const REPORT_SCHEDULE = 'contracts:report:schedule';
const AUDIT_READ = 'core:audit:read';
const PREVIEW_ROWS = 200;

const templateListQuery = z.object({
  archived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

interface TemplateRow extends Record<string, unknown> {
  id: string;
  name: string;
  description: string | null;
  kind: ReportTemplate['kind'];
  definition: Record<string, unknown>;
  shared: boolean;
  owner_user_id: string;
  owner_name: string;
  archived_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface ScheduleRow extends Record<string, unknown> {
  id: string;
  name: string;
  template_id: string;
  template_name: string;
  template_kind: string;
  frequency: ReportSchedule['frequency'];
  weekday: number | null;
  month_day: number | null;
  interval_days: number | null;
  hour: number;
  format: ReportSchedule['format'];
  recipients: { membershipId: string; name: string }[];
  email_link: boolean;
  active: boolean;
  responsible_user_id: string;
  responsible_name: string;
  last_run_at: Date | null;
  next_run_at: Date | null;
  last_status: string | null;
  last_error: string | null;
}

const TEMPLATE_SELECT = sql`
  select t.id, t.name, t.description, t.kind, t.definition, t.shared, t.owner_user_id,
    u.full_name as owner_name, t.archived_at, t.created_at, t.updated_at
  from contracts.report_templates t join core.users u on u.id = t.owner_user_id`;

const SCHEDULE_SELECT = sql`
  select s.id, s.name, s.template_id, t.name as template_name, t.kind as template_kind,
    s.frequency, s.weekday, s.month_day, s.interval_days, s.hour, s.format, s.email_link,
    s.active, s.responsible_user_id, ru.full_name as responsible_name, s.last_run_at,
    s.next_run_at, s.last_status, s.last_error,
    coalesce((select json_agg(json_build_object('membershipId', m.id, 'name', mu.full_name)
                order by mu.full_name)
              from core.memberships m join core.users mu on mu.id = m.user_id
              where m.id = any(s.recipient_membership_ids)), '[]'::json) as recipients
  from contracts.report_schedules s
  join contracts.report_templates t on t.tenant_id = s.tenant_id and t.id = s.template_id
  join core.users ru on ru.id = s.responsible_user_id`;

/**
 * Construtor de relatórios, modelos salvos e agendamentos (fase 10, §11.4 e §11.5). O
 * construtor só aceita chaves de conjuntos definidos no código; a consulta roda com o alcance
 * de quem lê. Modelos guardam só a definição. Agendamentos geram o arquivo no worker com o
 * alcance de cada destinatário a cada execução.
 */
@ApiTags('Relatórios')
@Controller({ version: '1' })
export class ReportBuilderController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  @Get('report-builder/datasets')
  @RequirePermission(REPORT_READ)
  datasets(@CurrentTenant() tenant: TenantRequestContext): Promise<BuilderDatasetInfo[]> {
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      const { rows } = await tx.execute<{ code: string; ok: boolean }>(sql`
        select m.code, core.module_enabled(m.code) as ok
        from unnest(string_to_array(${[...new Set(BUILDER_DATASETS.map((d) => d.module))].join(',')}, ',')) as m(code)`);
      const enabled = new Set(rows.filter((r) => r.ok).map((r) => r.code));
      return BUILDER_DATASETS.map((ds) => ({
        code: ds.code,
        title: ds.title,
        available: enabled.has(ds.module) && canReadArea(ds.permission, perms),
        periodField: ds.periodField,
        fields: allowedFields(ds, perms).map((f) => ({
          key: f.key,
          label: f.label,
          type: f.type,
          operators: OPERATORS_BY_TYPE[f.type],
          ...(f.options ? { options: f.options } : {}),
        })),
      }));
    });
  }

  /** Prévia das primeiras linhas, com o alcance de quem monta. */
  @Post('report-builder/preview')
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequirePermission(REPORT_BUILD)
  preview(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<BuilderPreview> {
    const def = parseBody(builderDefinitionSchema, raw) as BuilderDefinition;
    return this.tenantDb.run(tenant, async (tx) => {
      const r = await this.run(tx, tenant, {
        ...def,
        limit: Math.min(def.limit ?? PREVIEW_ROWS, PREVIEW_ROWS),
      });
      return {
        columns: r.columns.map((c) => ({ key: c.key, label: c.label, type: c.type })),
        rows: r.rows,
        truncated: r.truncated,
      };
    });
  }

  /** XLSX ou CSV do construtor, na hora. */
  @Post('report-builder/export')
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequirePermission(REPORT_BUILD)
  async export(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const body = parseBody(builderExportSchema, raw);
    const def = body.definition as BuilderDefinition;
    const { buffer, name } = await this.tenantDb.run(tenant, async (tx) => {
      const r = await this.run(tx, tenant, def);
      const ds = BUILDER_DATASETS.find((d) => d.code === def.dataset)!;
      const title = body.title ?? `Relatório de ${ds.title.toLowerCase()}`;
      const { rows: head } = await tx.execute<{ who: string; tenant: string; now: string }>(sql`
        select u.full_name as who, t.name as tenant,
          to_char(now() at time zone coalesce(t.timezone, 'America/Sao_Paulo'), 'DD/MM/YYYY HH24:MI') as now
        from core.users u, core.tenants t where u.id = ${tenant.userId} and t.id = ${tenant.tenantId}`);
      const h = head[0]!;
      const header: [string, string][] = [
        ['Órgão', h.tenant],
        ['Relatório', title],
        ['Conjunto de dados', ds.title],
        ['Registros', String(r.rows.length)],
        ['Gerado em', h.now],
        ['Responsável', h.who],
      ];
      await this.audit.record(tx, tenant, {
        action: 'report.builder_exported',
        entityType: 'report',
        after: { ...body },
      });
      const sections = [builderSection(ds.title, r)];
      const slug = title
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase()
        .slice(0, 80);
      return body.format === 'csv'
        ? { buffer: reportToCsv(header, sections, GENERAL_REPORT_NOTICE), name: `${slug}.csv` }
        : { buffer: reportToXlsx(header, sections, GENERAL_REPORT_NOTICE), name: `${slug}.xlsx` };
    });
    res.setHeader(
      'content-type',
      body.format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('content-disposition', `attachment; filename="${name}"`);
    res.setHeader('x-content-type-options', 'nosniff');
    return new StreamableFile(buffer);
  }

  // ------------------------------------------------------------------------------- Modelos

  /** Modelos próprios e os compartilhados no órgão. */
  @Get('report-templates')
  @RequirePermission(REPORT_READ)
  templates(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<ReportTemplate[]> {
    const q = parseQuery(templateListQuery, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<TemplateRow>(sql`
        ${TEMPLATE_SELECT}
        where (t.owner_user_id = ${tenant.userId} or t.shared)
          and ${q.archived ? sql`t.archived_at is not null and t.owner_user_id = ${tenant.userId}` : sql`t.archived_at is null`}
        order by t.name`);
      return rows.map((r) => this.toTemplate(r, tenant));
    });
  }

  @Get('report-templates/:id')
  @RequirePermission(REPORT_READ)
  template(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportTemplate> {
    return this.tenantDb.run(tenant, async (tx) =>
      this.toTemplate(await this.loadTemplate(tx, tenant, id), tenant),
    );
  }

  @Post('report-templates')
  @RequirePermission(REPORT_BUILD)
  createTemplate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<ReportTemplate> {
    const body = parseBody(reportTemplateInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.validateDefinition(tx, tenant, body);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.report_templates (tenant_id, name, description, kind, definition,
          shared, owner_user_id, created_by, updated_by)
        values (${tenant.tenantId}, ${body.name}, ${body.description ?? null}, ${body.kind},
          ${JSON.stringify(body.definition)}::jsonb, ${body.shared}, ${tenant.userId},
          ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'report_template.created',
        entityType: 'report_template',
        entityId: id,
        after: body,
      });
      return this.toTemplate(await this.loadTemplate(tx, tenant, id), tenant);
    });
  }

  @Patch('report-templates/:id')
  @RequirePermission(REPORT_BUILD)
  updateTemplate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ReportTemplate> {
    const body = parseBody(reportTemplateInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.ownTemplate(tx, tenant, id);
      if (before.kind !== body.kind) fieldError('kind', 'o tipo do modelo não muda');
      await this.validateDefinition(tx, tenant, body);
      await tx.execute(sql`
        update contracts.report_templates set name = ${body.name},
          description = ${body.description ?? null}, definition = ${JSON.stringify(body.definition)}::jsonb,
          shared = ${body.shared}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'report_template.updated',
        entityType: 'report_template',
        entityId: id,
        before: { name: before.name, definition: before.definition, shared: before.shared },
        after: body,
      });
      return this.toTemplate(await this.loadTemplate(tx, tenant, id), tenant);
    });
  }

  /** Arquiva (não apaga) e desativa os agendamentos do modelo. */
  @Post('report-templates/:id/archive')
  @RequirePermission(REPORT_BUILD)
  archiveTemplate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportTemplate> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.ownTemplate(tx, tenant, id);
      await tx.execute(sql`
        update contracts.report_templates set archived_at = coalesce(archived_at, now()),
          updated_by = ${tenant.userId} where id = ${id}`);
      await tx.execute(sql`
        update contracts.report_schedules set active = false, next_run_at = null,
          updated_by = ${tenant.userId} where template_id = ${id} and active`);
      await this.audit.record(tx, tenant, {
        action: 'report_template.archived',
        entityType: 'report_template',
        entityId: id,
      });
      return this.toTemplate(await this.loadTemplate(tx, tenant, id), tenant);
    });
  }

  /** Roda um modelo do construtor (prévia com o alcance de quem roda). */
  @Post('report-templates/:id/run')
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequirePermission(REPORT_READ)
  runTemplate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<BuilderPreview> {
    return this.tenantDb.run(tenant, async (tx) => {
      const t = await this.loadTemplate(tx, tenant, id);
      if (t.kind !== 'construtor') {
        throw new ProblemException(
          'invalidState',
          'Modelos da central são emitidos pela central de relatórios.',
        );
      }
      const def = t.definition as unknown as BuilderDefinition;
      const r = await this.run(tx, tenant, {
        ...def,
        limit: Math.min(def.limit ?? PREVIEW_ROWS, PREVIEW_ROWS),
      });
      return {
        columns: r.columns.map((c) => ({ key: c.key, label: c.label, type: c.type })),
        rows: r.rows,
        truncated: r.truncated,
      };
    });
  }

  // ------------------------------------------------------------------------- Agendamentos

  /** Os agendamentos de que a pessoa é responsável (todos, com leitura da auditoria). */
  @Get('report-schedules')
  @RequirePermission(REPORT_READ)
  schedules(@CurrentTenant() tenant: TenantRequestContext): Promise<ReportSchedule[]> {
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      const mine = perms.has(AUDIT_READ)
        ? sql`true`
        : sql`s.responsible_user_id = ${tenant.userId}`;
      const { rows } = await tx.execute<ScheduleRow>(sql`
        ${SCHEDULE_SELECT} where ${mine} order by s.active desc, s.name`);
      return rows.map((r) => this.toSchedule(r));
    });
  }

  @Post('report-schedules')
  @RequirePermission(REPORT_SCHEDULE)
  createSchedule(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<ReportSchedule> {
    const body = parseBody(reportScheduleInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const t = await this.loadTemplate(tx, tenant, body.templateId);
      if (t.archived_at) fieldError('templateId', 'modelo arquivado');
      const recipients = await this.validRecipients(tx, body.recipientMembershipIds);
      const next = await this.nextRun(tx, tenant, body, null);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.report_schedules (tenant_id, template_id, name, frequency, weekday,
          month_day, interval_days, hour, format, recipient_membership_ids, email_link,
          responsible_user_id, next_run_at, created_by, updated_by)
        values (${tenant.tenantId}, ${body.templateId}, ${body.name}, ${body.frequency},
          ${body.weekday ?? null}, ${body.monthDay ?? null}, ${body.intervalDays ?? null},
          ${body.hour}, ${body.format}, ${`{${recipients.join(',')}}`}::uuid[], ${body.emailLink},
          ${tenant.userId}, ${next.toISOString()}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'report_schedule.created',
        entityType: 'report_schedule',
        entityId: id,
        after: body,
      });
      return this.toSchedule(await this.loadSchedule(tx, tenant, id));
    });
  }

  @Patch('report-schedules/:id')
  @RequirePermission(REPORT_SCHEDULE)
  updateSchedule(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ReportSchedule> {
    const body = parseBody(reportScheduleInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.ownSchedule(tx, tenant, id);
      const t = await this.loadTemplate(tx, tenant, body.templateId);
      if (t.archived_at) fieldError('templateId', 'modelo arquivado');
      const recipients = await this.validRecipients(tx, body.recipientMembershipIds);
      const next = before.active ? await this.nextRun(tx, tenant, body, before.last_run_at) : null;
      await tx.execute(sql`
        update contracts.report_schedules set template_id = ${body.templateId}, name = ${body.name},
          frequency = ${body.frequency}, weekday = ${body.weekday ?? null},
          month_day = ${body.monthDay ?? null}, interval_days = ${body.intervalDays ?? null},
          hour = ${body.hour}, format = ${body.format},
          recipient_membership_ids = ${`{${recipients.join(',')}}`}::uuid[],
          email_link = ${body.emailLink}, next_run_at = ${next?.toISOString() ?? null},
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'report_schedule.updated',
        entityType: 'report_schedule',
        entityId: id,
        after: body,
      });
      return this.toSchedule(await this.loadSchedule(tx, tenant, id));
    });
  }

  @Post('report-schedules/:id/deactivate')
  @RequirePermission(REPORT_SCHEDULE)
  deactivate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportSchedule> {
    return this.setActive(tenant, id, false);
  }

  @Post('report-schedules/:id/activate')
  @RequirePermission(REPORT_SCHEDULE)
  activate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportSchedule> {
    return this.setActive(tenant, id, true);
  }

  /** Antecipa a próxima execução para agora (o worker pega na próxima volta). */
  @Post('report-schedules/:id/run-now')
  @RequirePermission(REPORT_SCHEDULE)
  runNow(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportSchedule> {
    return this.tenantDb.run(tenant, async (tx) => {
      const s = await this.ownSchedule(tx, tenant, id);
      if (!s.active) throw new ProblemException('invalidState', 'Ative o agendamento antes.');
      await tx.execute(sql`
        update contracts.report_schedules set next_run_at = now(), updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'report_schedule.run_requested',
        entityType: 'report_schedule',
        entityId: id,
      });
      return this.toSchedule(await this.loadSchedule(tx, tenant, id));
    });
  }

  /** Últimas execuções, com a entrega de cada destinatário. */
  @Get('report-schedules/:id/runs')
  @RequirePermission(REPORT_READ)
  runs(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportScheduleRun[]> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.visibleSchedule(tx, tenant, id);
      const { rows } = await tx.execute<{
        id: string;
        started_at: Date;
        finished_at: Date | null;
        status: ReportScheduleRun['status'];
        error: string | null;
        delivered: number;
        failed: number;
        removed: number;
        deliveries: {
          id: string;
          recipient: string;
          status: ReportScheduleRun['deliveries'][number]['status'];
          reason: string | null;
          rows: number | null;
          emailed: boolean;
        }[];
      }>(sql`
        select r.id, r.started_at, r.finished_at, r.status, r.error, r.delivered, r.failed,
          r.removed,
          coalesce((select json_agg(json_build_object('id', d.id, 'recipient', u.full_name,
                      'status', d.status, 'reason', d.reason, 'rows', d.rows,
                      'emailed', d.emailed) order by u.full_name)
                    from contracts.report_deliveries d join core.users u on u.id = d.user_id
                    where d.run_id = r.id), '[]'::json) as deliveries
        from contracts.report_schedule_runs r where r.schedule_id = ${id}
        order by r.started_at desc limit 30`);
      return rows.map((r) => ({
        id: r.id,
        startedAt: iso(r.started_at)!,
        finishedAt: iso(r.finished_at),
        status: r.status,
        error: r.error,
        delivered: r.delivered,
        failed: r.failed,
        removed: r.removed,
        deliveries: r.deliveries,
      }));
    });
  }

  // --------------------------------------------------------------------------- Entregas

  /** Relatórios agendados recebidos por quem pergunta. */
  @Get('report-deliveries')
  @RequirePermission(REPORT_READ)
  deliveries(@CurrentTenant() tenant: TenantRequestContext): Promise<ReportDelivery[]> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        schedule_id: string;
        schedule_name: string;
        status: ReportDelivery['status'];
        reason: string | null;
        rows: number | null;
        created_at: Date;
        delivered_at: Date | null;
        file_name: string | null;
      }>(sql`
        select d.id, d.schedule_id, s.name as schedule_name, d.status, d.reason, d.rows,
          d.created_at, d.delivered_at, f.original_name as file_name
        from contracts.report_deliveries d
        join contracts.report_schedules s on s.tenant_id = d.tenant_id and s.id = d.schedule_id
        left join core.files f on f.tenant_id = d.tenant_id and f.id = d.file_id
        where d.user_id = ${tenant.userId}
        order by d.created_at desc limit 100`);
      return rows.map((r) => ({
        id: r.id,
        schedule: { id: r.schedule_id, name: r.schedule_name },
        status: r.status,
        reason: r.reason,
        rows: r.rows,
        createdAt: iso(r.created_at)!,
        deliveredAt: iso(r.delivered_at),
        fileName: r.file_name,
      }));
    });
  }

  /** Arquivo de uma entrega: só o destinatário baixa (o arquivo tem o alcance dele). */
  @Get('report-deliveries/:id/file')
  @RequirePermission(REPORT_READ)
  async deliveryFile(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ file_id: string | null }>(sql`
        select file_id from contracts.report_deliveries
        where id = ${id} and user_id = ${tenant.userId}`);
      const d = rows[0];
      if (!d) throw new ProblemException('notFound', 'Entrega não encontrada.');
      if (!d.file_id) throw new ProblemException('invalidState', 'Esta entrega não gerou arquivo.');
      const opened = await this.files.open(tx, d.file_id);
      await this.audit.record(tx, tenant, {
        action: 'report.delivery_downloaded',
        entityType: 'report_delivery',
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

  private async run(tx: Transaction, tenant: TenantRequestContext, def: BuilderDefinition) {
    try {
      const q = sqlRunner(tx);
      const { scope } = await builderAccess(q, tenant.membershipId, def);
      return await runBuilder(q, def, scope);
    } catch (err) {
      throw this.problem(err);
    }
  }

  private problem(err: unknown): unknown {
    if (err instanceof BuilderError) {
      try {
        fieldError(err.field, err.message);
      } catch (e) {
        return e;
      }
    }
    if (err instanceof ReportAccessError) {
      if (err.reason === 'contract') {
        return new ProblemException('notFound', 'Contrato não encontrado.');
      }
      return err.reason === 'module'
        ? new ProblemException('moduleNotEnabled', undefined, { module: err.detail })
        : new ProblemException('permissionDenied', undefined, { permission: err.detail });
    }
    if (err instanceof ScopeTooLargeError) {
      return new ProblemException(
        'invalidState',
        `Há ${err.what} demais no seu alcance para um só relatório. Use filtros.`,
      );
    }
    return err;
  }

  /** O modelo precisa rodar para quem o salva (chaves e acesso conferidos). */
  private async validateDefinition(
    tx: Transaction,
    tenant: TenantRequestContext,
    body: z.infer<typeof reportTemplateInputSchema>,
  ) {
    if (body.kind === 'construtor') {
      await this.run(tx, tenant, { ...(body.definition as BuilderDefinition), limit: 1 });
    } else {
      try {
        await centerAccess(sqlRunner(tx), tenant.membershipId, body.definition);
      } catch (err) {
        throw this.problem(err);
      }
    }
  }

  private async loadTemplate(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<TemplateRow> {
    const { rows } = await tx.execute<TemplateRow>(sql`
      ${TEMPLATE_SELECT} where t.id = ${id} and (t.owner_user_id = ${tenant.userId} or t.shared)`);
    if (!rows[0]) throw new ProblemException('notFound', 'Modelo não encontrado.');
    return rows[0];
  }

  private async ownTemplate(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const t = await this.loadTemplate(tx, tenant, id);
    if (t.owner_user_id !== tenant.userId) {
      throw new ProblemException('forbidden', 'Só quem criou o modelo pode alterá-lo.');
    }
    return t;
  }

  private toTemplate(r: TemplateRow, tenant: TenantRequestContext): ReportTemplate {
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      kind: r.kind,
      definition: r.definition,
      shared: r.shared,
      owner: { id: r.owner_user_id, name: r.owner_name },
      mine: r.owner_user_id === tenant.userId,
      archived: r.archived_at !== null,
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)!,
    };
  }

  private async loadSchedule(
    tx: Transaction,
    _tenant: TenantRequestContext,
    id: string,
  ): Promise<ScheduleRow> {
    const { rows } = await tx.execute<ScheduleRow>(sql`${SCHEDULE_SELECT} where s.id = ${id}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Agendamento não encontrado.');
    return rows[0];
  }

  private async visibleSchedule(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const s = await this.loadSchedule(tx, tenant, id);
    if (s.responsible_user_id === tenant.userId) return s;
    const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
    if (!perms.has(AUDIT_READ))
      throw new ProblemException('notFound', 'Agendamento não encontrado.');
    return s;
  }

  private async ownSchedule(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const s = await this.loadSchedule(tx, tenant, id);
    if (s.responsible_user_id !== tenant.userId) {
      throw new ProblemException('forbidden', 'Só o responsável altera o agendamento.');
    }
    return s;
  }

  private async setActive(tenant: TenantRequestContext, id: string, active: boolean) {
    return this.tenantDb.run(tenant, async (tx) => {
      const s = await this.ownSchedule(tx, tenant, id);
      let next: Date | null = null;
      if (active) {
        const t = await this.loadTemplate(tx, tenant, s.template_id);
        if (t.archived_at) throw new ProblemException('invalidState', 'O modelo está arquivado.');
        next = await this.nextRun(
          tx,
          tenant,
          {
            frequency: s.frequency,
            hour: s.hour,
            weekday: s.weekday,
            monthDay: s.month_day,
            intervalDays: s.interval_days,
          },
          s.last_run_at,
        );
      }
      await tx.execute(sql`
        update contracts.report_schedules set active = ${active},
          next_run_at = ${next?.toISOString() ?? null}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: active ? 'report_schedule.activated' : 'report_schedule.deactivated',
        entityType: 'report_schedule',
        entityId: id,
      });
      return this.toSchedule(await this.loadSchedule(tx, tenant, id));
    });
  }

  /** Destinatários: vínculos ativos do órgão, sem repetição. */
  private async validRecipients(tx: Transaction, ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)];
    const { rows } = await tx.execute<{ id: string }>(sql`
      select id from core.memberships
      where id = any(${`{${unique.join(',')}}`}::uuid[]) and status = 'active'`);
    if (rows.length !== unique.length) {
      fieldError('recipientMembershipIds', 'há destinatário sem vínculo ativo no órgão');
    }
    return unique;
  }

  private async nextRun(
    tx: Transaction,
    tenant: TenantRequestContext,
    s: {
      frequency: ReportSchedule['frequency'];
      hour: number;
      weekday?: number | null;
      monthDay?: number | null;
      intervalDays?: number | null;
    },
    lastRunAt: Date | null,
  ): Promise<Date> {
    const { rows } = await tx.execute<{ tz: string }>(sql`
      select coalesce(timezone, 'America/Sao_Paulo') as tz from core.tenants
      where id = ${tenant.tenantId}`);
    return nextRunAt(s, new Date(), rows[0]?.tz ?? 'America/Sao_Paulo', lastRunAt);
  }

  private toSchedule(r: ScheduleRow): ReportSchedule {
    return {
      id: r.id,
      name: r.name,
      template: { id: r.template_id, name: r.template_name, kind: r.template_kind },
      frequency: r.frequency,
      weekday: r.weekday,
      monthDay: r.month_day,
      intervalDays: r.interval_days,
      hour: r.hour,
      format: r.format,
      recipients: r.recipients,
      emailLink: r.email_link,
      active: r.active,
      responsible: { id: r.responsible_user_id, name: r.responsible_name },
      lastRunAt: iso(r.last_run_at),
      nextRunAt: iso(r.next_run_at),
      lastStatus: r.last_status,
      lastError: r.last_error,
    };
  }
}
