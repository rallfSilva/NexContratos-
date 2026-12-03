import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  checklistAnswerSchema,
  INSPECTION_KINDS,
  inspectionCompleteSchema,
  inspectionCreateSchema,
  inspectionListQuerySchema,
  inspectionRescheduleSchema,
  inspectionUpdateSchema,
  reasonBodySchema,
  type ChecklistAnswerInput,
  type ChecklistResponseType,
  type ConformityValue,
  type InspectionChecklistItem,
  type InspectionDetail,
  type InspectionKind,
  type InspectionResult,
  type InspectionStatus,
  type InspectionSummary,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { inspectionEvidenceFilter, listEvidences } from './evidences';
import { IdempotencyService } from './idempotency.service';
import { iso, recordHistory } from './record-history';

const READ = 'contracts:inspection:read';
const PERFORM = 'contracts:inspection:perform';

interface InspectionRow extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  plan_id: string | null;
  plan_version_id: string | null;
  kind: InspectionKind;
  status: InspectionStatus;
  status_reason: string | null;
  scheduled_start: Date;
  scheduled_end: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  location: string | null;
  objective: string;
  description: string | null;
  observations: string | null;
  pending_issues: string | null;
  responsible_membership_id: string;
  responsible_name: string;
  checklist_version_id: string | null;
  result: InspectionResult | null;
  overdue: boolean;
  version: number;
}

const COLUMNS = sql`
  i.id, i.number, i.year, i.contract_id, c.number as contract_number, s.name as supplier_name,
  i.plan_id, i.plan_version_id, i.kind, i.status, i.status_reason, i.scheduled_start,
  i.scheduled_end, i.started_at, i.completed_at, i.location, i.objective, i.description,
  i.observations, i.pending_issues, i.responsible_membership_id, ru.full_name as responsible_name,
  i.checklist_version_id, i.result, i.version,
  (i.status = 'agendada' and i.scheduled_start < now()) as overdue`;

const JOINS = sql`
  from contracts.inspections i
  join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  join core.memberships rm on rm.tenant_id = i.tenant_id and rm.id = i.responsible_membership_id
  join core.users ru on ru.id = rm.user_id`;

const toSummary = (r: InspectionRow): InspectionSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  planId: r.plan_id,
  kind: r.kind,
  status: r.status,
  scheduledStart: new Date(r.scheduled_start).toISOString(),
  scheduledEnd: iso(r.scheduled_end),
  location: r.location,
  objective: r.objective,
  responsible: { membershipId: r.responsible_membership_id, name: r.responsible_name },
  result: r.result,
  overdue: r.overdue,
});

const textOrNull = (v: string | null | undefined) => (v === undefined ? undefined : v);

/**
 * Inspeções e visitas técnicas (fase 05). Agendadas pelo cronograma do plano ou avulsas; o
 * fiscal inicia, responde o checklist publicado escolhido e conclui com resultado. Reagendar e
 * cancelar exigem justificativa; concluída ou cancelada não muda mais (o banco recusa). A lista
 * por período alimenta o calendário (mês, semana e lista).
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class InspectionsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly idempotency: IdempotencyService,
  ) {}

  /** Lista e calendário: filtros por contrato, situação, período, responsável e atraso. */
  @Get('inspections')
  @RequirePermission(READ)
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const q = parseQuery(inspectionListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`i.contract_id = ${q.contractId}`);
      if (q.status) where.push(sql`i.status = ${q.status}`);
      // período no fuso dos órgãos: [from 00:00, to 24:00)
      if (q.from) {
        where.push(
          sql`i.scheduled_start >= (${q.from}::date)::timestamp at time zone 'America/Sao_Paulo'`,
        );
      }
      if (q.to) {
        where.push(
          sql`i.scheduled_start < (${q.to}::date + 1)::timestamp at time zone 'America/Sao_Paulo'`,
        );
      }
      if (q.responsibleMembershipId) {
        where.push(sql`i.responsible_membership_id = ${q.responsibleMembershipId}`);
      }
      if (q.mine === 'true') {
        where.push(sql`(i.responsible_membership_id = ${tenant.membershipId} or exists (
          select 1 from contracts.inspection_participants p
          where p.inspection_id = i.id and p.membership_id = ${tenant.membershipId}))`);
      }
      if (q.overdue === 'true')
        where.push(sql`i.status = 'agendada' and i.scheduled_start < now()`);
      const { rows } = await tx.execute<InspectionRow & { total: number }>(sql`
        select ${COLUMNS}, count(*) over ()::int as total ${JOINS}
        where ${sql.join(where, sql` and `)}
        order by i.scheduled_start, i.id
        limit ${q.limit}`);
      return { items: rows.map(toSummary), total: rows[0]?.total ?? 0 };
    });
  }

  @Get('inspections/:id')
  @RequirePermission(READ)
  detail(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Agenda uma inspeção avulsa (ou extraordinária) no contrato. */
  @Post('contracts/:id/inspections')
  @RequirePermission(PERFORM)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ) {
    const body = parseBody(inspectionCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `inspection:${contractId}`, body, async () => {
        const contract = await this.access.lockForInspection(tx, tenant, contractId, PERFORM);
        if (!['active', 'suspended'].includes(contract.status)) {
          throw new ProblemException(
            'invalidState',
            'Inspeções são agendadas para contratos vigentes ou suspensos.',
          );
        }
        await this.assertMembership(tx, body.responsibleMembershipId, 'responsibleMembershipId');
        if (body.checklistVersionId) await this.assertPublished(tx, body.checklistVersionId);
        const { rows } = await tx.execute<{ id: string; number: number; year: number }>(sql`
          insert into contracts.inspections
            (tenant_id, contract_id, kind, scheduled_start, scheduled_end, location,
             responsible_membership_id, objective, description, checklist_version_id,
             created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.kind}, ${body.scheduledStart},
            ${body.scheduledEnd ?? null}, ${body.location ?? null}, ${body.responsibleMembershipId},
            ${body.objective}, ${body.description ?? null}, ${body.checklistVersionId ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id, number, year`);
        const created = rows[0]!;
        await this.replaceParticipants(tx, tenant, created.id, body.participants);
        await this.audit.record(tx, tenant, {
          action: 'inspection.scheduled',
          entityType: 'inspection',
          entityId: created.id,
          after: { contractId, ...body },
        });
        await this.timeline.record(
          tx,
          tenant,
          contractId,
          'inspection_scheduled',
          `Inspeção ${created.number}/${created.year} agendada (${INSPECTION_KINDS[body.kind].toLowerCase()}): ${body.objective}`,
          { inspectionId: created.id, scheduledStart: body.scheduledStart },
        );
        return { id: created.id, number: created.number, year: created.year };
      }),
    );
  }

  /** Edita dados da inspeção ainda aberta (o checklist só muda antes das primeiras respostas). */
  @Patch('inspections/:id')
  @RequirePermission(PERFORM)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(inspectionUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const insp = await this.loadForWrite(tx, tenant, id);
      if (!['agendada', 'em_andamento'].includes(insp.status)) {
        throw new ProblemException('invalidState', 'A inspeção está concluída ou cancelada.');
      }
      if (body.responsibleMembershipId) {
        await this.assertMembership(tx, body.responsibleMembershipId, 'responsibleMembershipId');
      }
      if (body.checklistVersionId) await this.assertPublished(tx, body.checklistVersionId);
      const fields: [string, unknown][] = [
        ['scheduled_end', body.scheduledEnd],
        ['location', textOrNull(body.location)],
        ['responsible_membership_id', body.responsibleMembershipId],
        ['objective', body.objective],
        ['description', textOrNull(body.description)],
        ['checklist_version_id', body.checklistVersionId],
        ['observations', textOrNull(body.observations)],
        ['pending_issues', textOrNull(body.pendingIssues)],
      ];
      const set = fields
        .filter(([, v]) => v !== undefined)
        .map(([c, v]) => sql`${sql.raw(c)} = ${v as string | null}`);
      if (body.scheduledEnd && body.scheduledEnd < new Date(insp.scheduled_start).toISOString()) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'scheduledEnd', message: 'o fim não pode ser antes do início' }],
        });
      }
      if (set.length > 0) {
        await this.guardDb(
          tx.execute(sql`
            update contracts.inspections set ${sql.join(set, sql`, `)}, updated_by = ${tenant.userId}
            where id = ${id}`),
        );
      }
      if (body.participants) await this.replaceParticipants(tx, tenant, id, body.participants);
      await this.audit.record(tx, tenant, {
        action: 'inspection.updated',
        entityType: 'inspection',
        entityId: id,
        after: body,
      });
      return { id };
    });
  }

  @Post('inspections/:id/reschedule')
  @RequirePermission(PERFORM)
  reschedule(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(inspectionRescheduleSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const insp = await this.loadForWrite(tx, tenant, id);
      if (insp.status !== 'agendada') {
        throw new ProblemException('invalidState', 'Só inspeções agendadas são reagendadas.');
      }
      await tx.execute(sql`
        update contracts.inspections
        set scheduled_start = ${body.scheduledStart}, scheduled_end = ${body.scheduledEnd ?? null},
          status_reason = ${body.reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'inspection.rescheduled',
        entityType: 'inspection',
        entityId: id,
        before: { scheduledStart: new Date(insp.scheduled_start).toISOString() },
        after: { scheduledStart: body.scheduledStart, scheduledEnd: body.scheduledEnd ?? null },
        reason: body.reason,
      });
      return { id, scheduledStart: body.scheduledStart };
    });
  }

  @Post('inspections/:id/start')
  @RequirePermission(PERFORM)
  start(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const insp = await this.loadForWrite(tx, tenant, id);
      if (insp.status !== 'agendada') {
        throw new ProblemException('invalidState', 'A inspeção não está agendada.');
      }
      await tx.execute(sql`
        update contracts.inspections
        set status = 'em_andamento', started_at = now(), updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'inspection.started',
        entityType: 'inspection',
        entityId: id,
      });
      return { id, status: 'em_andamento' };
    });
  }

  /**
   * Grava (ou corrige) a resposta de uma pergunta do checklist aplicado, com a inspeção em
   * andamento. Respostas "não conforme" e "parcialmente conforme" sugerem abrir ocorrência,
   * mas nada é aberto automaticamente.
   */
  @Put('inspections/:id/responses/:itemId')
  @RequirePermission(PERFORM)
  answer(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(checklistAnswerSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const insp = await this.loadForWrite(tx, tenant, id);
      if (insp.status !== 'em_andamento') {
        throw new ProblemException(
          'invalidState',
          'Inicie a inspeção para responder o checklist; concluída ou cancelada não muda.',
        );
      }
      if (!insp.checklist_version_id) {
        throw new ProblemException('invalidState', 'Esta inspeção não tem checklist aplicado.');
      }
      const { rows } = await tx.execute<{
        response_type: ChecklistResponseType;
        allow_not_applicable: boolean;
      }>(sql`
        select response_type, allow_not_applicable from contracts.checklist_template_items
        where id = ${itemId} and template_version_id = ${insp.checklist_version_id}`);
      const item = rows[0];
      if (!item) throw new ProblemException('notFound', 'Pergunta não encontrada neste checklist.');
      const value = answerValue(item.response_type, item.allow_not_applicable, body);
      const { rows: saved } = await tx.execute<{ id: string }>(sql`
        insert into contracts.inspection_checklist_responses
          (tenant_id, inspection_id, template_item_id, conformity, boolean_value, text_value,
           number_value, date_value, observation, created_by, updated_by)
        values (${tenant.tenantId}, ${id}, ${itemId}, ${value.conformity}, ${value.booleanValue},
          ${value.textValue}, ${value.numberValue}, ${value.dateValue},
          ${body.observation ?? null}, ${tenant.userId}, ${tenant.userId})
        on conflict (inspection_id, template_item_id) do update set
          conformity = excluded.conformity, boolean_value = excluded.boolean_value,
          text_value = excluded.text_value, number_value = excluded.number_value,
          date_value = excluded.date_value, observation = excluded.observation,
          updated_by = excluded.updated_by
        returning id`);
      const suggestOccurrence =
        value.conformity === 'nao_conforme' || value.conformity === 'parcialmente_conforme';
      return { id: saved[0]!.id, itemId, suggestOccurrence };
    });
  }

  @Post('inspections/:id/complete')
  @RequirePermission(PERFORM)
  complete(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(inspectionCompleteSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const insp = await this.loadForWrite(tx, tenant, id);
      if (insp.status !== 'em_andamento') {
        throw new ProblemException('invalidState', 'Só a inspeção em andamento é concluída.');
      }
      if (insp.checklist_version_id) {
        const { rows } = await tx.execute<{ position: number; question: string }>(sql`
          select it.position, it.question
          from contracts.checklist_template_items it
          left join contracts.inspection_checklist_responses r
            on r.inspection_id = ${id} and r.template_item_id = it.id
          where it.template_version_id = ${insp.checklist_version_id} and it.required
            and (r.id is null or num_nonnulls(r.conformity, r.boolean_value, r.text_value,
              r.number_value, r.date_value) = 0)
          order by it.position`);
        if (rows.length > 0) {
          throw new ProblemException(
            'validation',
            'Responda as perguntas obrigatórias do checklist antes de concluir.',
            {
              errors: rows.map((r) => ({
                field: `checklist.${r.position}`,
                message: `pergunta ${r.position} sem resposta: ${r.question}`,
              })),
            },
          );
        }
        // Perguntas que exigem evidência quando a resposta aponta falha.
        const { rows: missing } = await tx.execute<{ position: number; question: string }>(sql`
          select it.position, it.question
          from contracts.checklist_template_items it
          join contracts.inspection_checklist_responses r
            on r.inspection_id = ${id} and r.template_item_id = it.id
          where it.template_version_id = ${insp.checklist_version_id}
            and it.evidence_on_non_conformity
            and r.conformity in ('nao_conforme', 'parcialmente_conforme')
            and not exists (
              select 1 from contracts.inspection_evidences e
              where e.checklist_response_id = r.id and e.status = 'ativa')
          order by it.position`);
        if (missing.length > 0) {
          throw new ProblemException(
            'validation',
            'Anexe evidência às respostas não conformes que a exigem antes de concluir.',
            {
              errors: missing.map((r) => ({
                field: `checklist.${r.position}`,
                message: `pergunta ${r.position} exige evidência da não conformidade: ${r.question}`,
              })),
            },
          );
        }
      }
      await tx.execute(sql`
        update contracts.inspections
        set status = 'concluida', completed_at = now(), result = ${body.result},
          observations = coalesce(${body.observations ?? null}, observations),
          pending_issues = coalesce(${body.pendingIssues ?? null}, pending_issues),
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'inspection.completed',
        entityType: 'inspection',
        entityId: id,
        after: body,
      });
      await this.timeline.record(
        tx,
        tenant,
        insp.contract_id,
        'inspection_completed',
        `Inspeção ${insp.number}/${insp.year} concluída: ${body.result === 'conforme' ? 'conforme' : body.result === 'nao_conforme' ? 'não conforme' : 'conforme com ressalvas'}`,
        { inspectionId: id, result: body.result },
      );
      return { id, status: 'concluida', result: body.result };
    });
  }

  @Post('inspections/:id/cancel')
  @RequirePermission(PERFORM)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const insp = await this.loadForWrite(tx, tenant, id);
      if (!['agendada', 'em_andamento'].includes(insp.status)) {
        throw new ProblemException('invalidState', 'A inspeção já está concluída ou cancelada.');
      }
      await tx.execute(sql`
        update contracts.inspections
        set status = 'cancelada', status_reason = ${body.reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'inspection.cancelled',
        entityType: 'inspection',
        entityId: id,
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        insp.contract_id,
        'inspection_cancelled',
        `Inspeção ${insp.number}/${insp.year} cancelada: ${body.reason}`,
        { inspectionId: id },
      );
      return { id, status: 'cancelada' };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async loadVisible(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<InspectionRow> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<InspectionRow>(sql`
      select ${COLUMNS} ${JOINS}
      where i.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Inspeção não encontrada.');
    return rows[0];
  }

  /** Inspeção visível e designação vigente no contrato; trava a linha para a transação. */
  private async loadForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<InspectionRow> {
    const insp = await this.loadVisible(tx, tenant, id);
    await this.access.lockForInspection(tx, tenant, insp.contract_id, PERFORM);
    await tx.execute(sql`select 1 from contracts.inspections where id = ${id} for update`);
    return this.loadVisible(tx, tenant, id);
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<InspectionDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows: participants } = await tx.execute<{
      id: string;
      membership_id: string | null;
      name: string;
      role: string | null;
    }>(sql`
      select p.id, p.membership_id, coalesce(u.full_name, p.name) as name, p.role
      from contracts.inspection_participants p
      left join core.memberships m on m.tenant_id = p.tenant_id and m.id = p.membership_id
      left join core.users u on u.id = m.user_id
      where p.inspection_id = ${id}
      order by p.created_at, p.id`);
    let checklist: InspectionDetail['checklist'] = null;
    if (r.checklist_version_id) {
      const { rows: head } = await tx.execute<{
        template_id: string;
        name: string;
        version_number: number;
      }>(sql`
        select v.template_id, t.name, v.version_number
        from contracts.checklist_template_versions v
        join contracts.checklist_templates t on t.tenant_id = v.tenant_id and t.id = v.template_id
        where v.id = ${r.checklist_version_id}`);
      const { rows: items } = await tx.execute<ChecklistRow>(sql`
        select it.id, it.position, it.section, it.question, it.criterion, it.response_type,
          it.required, it.allow_not_applicable, it.evidence_on_non_conformity, it.number_unit,
          rs.id as response_id, rs.conformity, rs.boolean_value, rs.text_value,
          rs.number_value::text as number_value, rs.date_value::text as date_value,
          rs.observation, au.full_name as answered_by, rs.updated_at as answered_at
        from contracts.checklist_template_items it
        left join contracts.inspection_checklist_responses rs
          on rs.inspection_id = ${id} and rs.template_item_id = it.id
        left join core.users au on au.id = coalesce(rs.updated_by, rs.created_by)
        where it.template_version_id = ${r.checklist_version_id}
        order by it.position`);
      checklist = {
        versionId: r.checklist_version_id,
        templateId: head[0]!.template_id,
        templateName: head[0]!.name,
        versionNumber: head[0]!.version_number,
        items: items.map(toChecklistItem),
      };
    }
    return {
      ...toSummary(r),
      planVersionId: r.plan_version_id,
      description: r.description,
      observations: r.observations,
      pendingIssues: r.pending_issues,
      statusReason: r.status_reason,
      startedAt: iso(r.started_at),
      completedAt: iso(r.completed_at),
      version: r.version,
      participants: participants.map((p) => ({
        id: p.id,
        membershipId: p.membership_id,
        name: p.name,
        role: p.role,
      })),
      checklist,
      myDesignationRoles: await this.access.designationRoles(tx, tenant, r.contract_id),
      evidences: await listEvidences(tx, inspectionEvidenceFilter(id)),
      history: await recordHistory(tx, [id]),
    };
  }

  private async replaceParticipants(
    tx: Transaction,
    tenant: TenantRequestContext,
    inspectionId: string,
    participants: { membershipId?: string | null; name?: string | null; role?: string | null }[],
  ): Promise<void> {
    for (const [i, p] of participants.entries()) {
      if (p.membershipId) await this.assertMembership(tx, p.membershipId, `participants.${i}`);
    }
    await tx.execute(
      sql`delete from contracts.inspection_participants where inspection_id = ${inspectionId}`,
    );
    for (const p of participants) {
      await tx.execute(sql`
        insert into contracts.inspection_participants
          (tenant_id, inspection_id, membership_id, name, role, created_by)
        values (${tenant.tenantId}, ${inspectionId}, ${p.membershipId ?? null},
          ${p.name ?? null}, ${p.role ?? null}, ${tenant.userId})`);
    }
  }

  private async assertMembership(tx: Transaction, membershipId: string, field: string) {
    const { rows } = await tx.execute(sql`
      select 1 from core.memberships where id = ${membershipId} and status = 'active'`);
    if (rows.length === 0) {
      throw new ProblemException('validation', 'Verifique os campos informados.', {
        errors: [{ field, message: 'servidor não encontrado' }],
      });
    }
  }

  private async assertPublished(tx: Transaction, versionId: string) {
    const { rows } = await tx.execute<{ status: string; active: boolean }>(sql`
      select v.status, t.active from contracts.checklist_template_versions v
      join contracts.checklist_templates t on t.tenant_id = v.tenant_id and t.id = v.template_id
      where v.id = ${versionId}`);
    if (rows[0]?.status !== 'publicada' || !rows[0].active) {
      throw new ProblemException('validation', 'Verifique os campos informados.', {
        errors: [
          {
            field: 'checklistVersionId',
            message: 'escolha um checklist publicado e ativo',
          },
        ],
      });
    }
  }

  /** Traduz as recusas do banco (checklist travado depois das respostas) em 409. */
  private async guardDb<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (dbConstraint(error) === 'inspections_checklist_locked') {
        throw new ProblemException(
          'invalidState',
          'O checklist não muda depois das primeiras respostas.',
        );
      }
      throw error;
    }
  }
}

interface ChecklistRow extends Record<string, unknown> {
  id: string;
  position: number;
  section: string | null;
  question: string;
  criterion: string | null;
  response_type: ChecklistResponseType;
  required: boolean;
  allow_not_applicable: boolean;
  evidence_on_non_conformity: boolean;
  number_unit: string | null;
  response_id: string | null;
  conformity: ConformityValue | null;
  boolean_value: boolean | null;
  text_value: string | null;
  number_value: string | null;
  date_value: string | null;
  observation: string | null;
  answered_by: string | null;
  answered_at: Date | null;
}

const toChecklistItem = (r: ChecklistRow): InspectionChecklistItem => ({
  id: r.id,
  position: r.position,
  section: r.section,
  question: r.question,
  criterion: r.criterion,
  responseType: r.response_type,
  required: r.required,
  allowNotApplicable: r.allow_not_applicable,
  evidenceOnNonConformity: r.evidence_on_non_conformity,
  numberUnit: r.number_unit,
  response: r.response_id
    ? {
        id: r.response_id,
        conformity: r.conformity,
        booleanValue: r.boolean_value,
        textValue: r.text_value,
        numberValue: r.number_value,
        dateValue: r.date_value,
        observation: r.observation,
        answeredBy: r.answered_by,
        answeredAt: new Date(r.answered_at!).toISOString(),
      }
    : null,
});

/** O valor informado precisa casar com o tipo da pergunta; os demais ficam nulos. */
function answerValue(
  type: ChecklistResponseType,
  allowNotApplicable: boolean,
  body: ChecklistAnswerInput,
) {
  const value = {
    conformity: null as string | null,
    booleanValue: null as boolean | null,
    textValue: null as string | null,
    numberValue: null as string | null,
    dateValue: null as string | null,
  };
  const wrong = (field: string, message: string) =>
    new ProblemException('validation', 'Verifique os campos informados.', {
      errors: [{ field, message }],
    });
  const given = {
    conformity: body.conformity,
    yes_no: body.booleanValue,
    text: body.textValue,
    number: body.numberValue,
    date: body.dateValue,
  };
  const other = Object.entries(given).find(([k, v]) => k !== type && v !== null && v !== undefined);
  if (other) throw wrong(other[0], 'este valor não corresponde ao tipo da pergunta');
  switch (type) {
    case 'conformity':
      if (body.conformity === 'nao_aplicavel' && !allowNotApplicable) {
        throw wrong('conformity', 'esta pergunta não aceita "não aplicável"');
      }
      value.conformity = body.conformity ?? null;
      break;
    case 'yes_no':
      value.booleanValue = body.booleanValue ?? null;
      break;
    case 'text':
      value.textValue = body.textValue ?? null;
      break;
    case 'number':
      value.numberValue = body.numberValue ?? null;
      break;
    case 'date':
      value.dateValue = body.dateValue ?? null;
      break;
  }
  return value;
}

function dbConstraint(error: unknown): string | undefined {
  let e: unknown = error;
  while (e && typeof e === 'object') {
    const pg = e as { constraint?: string; cause?: unknown };
    if (pg.constraint) return pg.constraint;
    e = pg.cause;
  }
  return undefined;
}
