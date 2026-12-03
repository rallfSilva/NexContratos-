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
  Query,
} from '@nestjs/common';
import {
  PERIODICITIES,
  planCreateSchema,
  planDecisionSchema,
  planNewVersionSchema,
  planUpdateSchema,
  planVersionUpdateSchema,
  reasonBodySchema,
  type ObjectType,
  type Periodicity,
  type PlanDetail,
  type PlanStatus,
  type PlanSummary,
  type PlanVersion,
  type PlanVersionInput,
  type PlanVersionStatus,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { SegregationOfDutiesService } from '../../../core/access/sod.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess, uuidList } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { isUniqueViolation } from '../shared';
import { IdempotencyService } from './idempotency.service';
import { scheduleDates } from './plan-schedule';
import { iso, recordHistory, todayLocal } from './record-history';

const READ = 'contracts:inspection:read';
const MANAGE = 'contracts:inspection:plan_manage';
const APPROVE = 'contracts:inspection:plan_approve';

const listQuerySchema = z.object({
  contractId: z.uuid().optional(),
  status: z.enum(['rascunho', 'vigente', 'encerrado']).optional(),
});

interface PlanRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  contract_number: string;
  title: string;
  object_type: ObjectType;
  status: PlanStatus;
  status_reason: string | null;
  current_version_id: string | null;
  current_version_number: number | null;
  current_periodicity: Periodicity | null;
  open_version_id: string | null;
  open_version_number: number | null;
  open_version_status: PlanVersionStatus | null;
  scheduled: number;
  updated_at: Date;
}

interface VersionRow extends Record<string, unknown> {
  id: string;
  plan_id: string;
  version_number: number;
  status: PlanVersionStatus;
  status_reason: string | null;
  objectives: string;
  scope: string;
  periodicity: Periodicity;
  starts_on: string;
  ends_on: string | null;
  verification_criteria: string | null;
  risks: string | null;
  notes: string | null;
  change_reason: string | null;
  submitted_at: Date | null;
  submitted_by: string | null;
  submitted_by_id: string | null;
  decided_at: Date | null;
  decided_by: string | null;
  created_at: Date;
}

const PLAN_COLUMNS = sql`
  p.id, p.contract_id, c.number as contract_number, p.title, p.object_type, p.status,
  p.status_reason, p.current_version_id, p.updated_at,
  cv.version_number as current_version_number, cv.periodicity as current_periodicity,
  ov.id as open_version_id, ov.version_number as open_version_number,
  ov.status as open_version_status,
  (select count(*)::int from contracts.inspections i
    where i.plan_id = p.id and i.status = 'agendada') as scheduled`;

const PLAN_JOINS = sql`
  from contracts.inspection_plans p
  join contracts.contracts c on c.tenant_id = p.tenant_id and c.id = p.contract_id
  left join contracts.inspection_plan_versions cv
    on cv.tenant_id = p.tenant_id and cv.id = p.current_version_id
  left join contracts.inspection_plan_versions ov
    on ov.plan_id = p.id and ov.status in ('rascunho', 'aguardando_aprovacao')`;

const toSummary = (r: PlanRow): PlanSummary => ({
  id: r.id,
  contractId: r.contract_id,
  contractNumber: r.contract_number,
  title: r.title,
  objectType: r.object_type,
  status: r.status,
  currentVersion:
    r.current_version_id && r.current_version_number !== null && r.current_periodicity
      ? {
          id: r.current_version_id,
          versionNumber: r.current_version_number,
          periodicity: r.current_periodicity,
        }
      : null,
  openVersion:
    r.open_version_id && r.open_version_number !== null && r.open_version_status
      ? {
          id: r.open_version_id,
          versionNumber: r.open_version_number,
          status: r.open_version_status,
        }
      : null,
  scheduledInspections: r.scheduled,
  updatedAt: new Date(r.updated_at).toISOString(),
});

/**
 * Planos de fiscalização (fase 05). O plano guarda título e tipo de objeto; o conteúdo fica em
 * versões. Uma versão vai do rascunho à aprovação do gestor designado; aprovada, não muda mais
 * (o banco recusa) e passa a valer: a anterior é substituída e o cronograma agenda as próximas
 * inspeções. Escrever exige designação vigente no contrato.
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class InspectionPlansController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly sod: SegregationOfDutiesService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('inspection-plans')
  @RequirePermission(READ)
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const q = parseQuery(listQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`p.contract_id = ${q.contractId}`);
      if (q.status) where.push(sql`p.status = ${q.status}`);
      const { rows } = await tx.execute<PlanRow>(sql`
        select ${PLAN_COLUMNS} ${PLAN_JOINS}
        where ${sql.join(where, sql` and `)}
        order by p.updated_at desc
        limit 500`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('inspection-plans/:id')
  @RequirePermission(READ)
  detail(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  @Get('inspection-plans/:id/history')
  @RequirePermission(READ)
  history(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.loadPlan(tx, tenant, id);
      const { rows } = await tx.execute<{ id: string }>(
        sql`select id from contracts.inspection_plan_versions where plan_id = ${id}`,
      );
      return { items: await recordHistory(tx, [id, ...rows.map((r) => r.id)]) };
    });
  }

  @Post('contracts/:id/inspection-plans')
  @RequirePermission(MANAGE)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ) {
    const body = parseBody(planCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `plan:${contractId}`, body, async () => {
        const contract = await this.access.lockForInspection(tx, tenant, contractId, MANAGE);
        if (!['active', 'suspended'].includes(contract.status)) {
          throw new ProblemException(
            'invalidState',
            'Planos de fiscalização são feitos para contratos vigentes ou suspensos.',
          );
        }
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.inspection_plans
            (tenant_id, contract_id, title, object_type, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.title}, ${body.objectType},
            ${tenant.userId}, ${tenant.userId})
          returning id`);
        const planId = rows[0]!.id;
        const versionId = await this.insertVersion(tx, tenant, contractId, planId, 1, body, null);
        await this.audit.record(tx, tenant, {
          action: 'inspection_plan.created',
          entityType: 'inspection_plan',
          entityId: planId,
          after: { contractId, title: body.title, objectType: body.objectType, versionId },
        });
        return { id: planId, versionId };
      }),
    );
  }

  @Patch('inspection-plans/:id')
  @RequirePermission(MANAGE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(planUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const plan = await this.loadPlan(tx, tenant, id);
      await this.access.lockForInspection(tx, tenant, plan.contract_id, MANAGE);
      if (plan.status === 'encerrado') {
        throw new ProblemException('invalidState', 'O plano está encerrado.');
      }
      await tx.execute(sql`
        update contracts.inspection_plans set
          title = coalesce(${body.title ?? null}, title),
          object_type = coalesce(${body.objectType ?? null}, object_type),
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'inspection_plan.updated',
        entityType: 'inspection_plan',
        entityId: id,
        before: { title: plan.title, objectType: plan.object_type },
        after: body,
      });
      return { id };
    });
  }

  /** Nova versão de um plano já aprovado (ou depois de uma reprovação), com motivo. */
  @Post('inspection-plans/:id/versions')
  @RequirePermission(MANAGE)
  newVersion(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ) {
    const body = parseBody(planNewVersionSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `plan-version:${id}`, body, async () => {
        const plan = await this.loadPlan(tx, tenant, id);
        await this.access.lockForInspection(tx, tenant, plan.contract_id, MANAGE);
        if (plan.status === 'encerrado') {
          throw new ProblemException('invalidState', 'O plano está encerrado.');
        }
        if (plan.open_version_id) {
          throw new ProblemException(
            'invalidState',
            'Já existe uma versão em elaboração ou aguardando aprovação neste plano.',
          );
        }
        const { rows } = await tx.execute<{ next: number }>(sql`
          select coalesce(max(version_number), 0)::int + 1 as next
          from contracts.inspection_plan_versions where plan_id = ${id}`);
        const versionId = await this.insertVersion(
          tx,
          tenant,
          plan.contract_id,
          id,
          rows[0]!.next,
          body,
          body.changeReason,
        );
        await this.audit.record(tx, tenant, {
          action: 'inspection_plan.version_created',
          entityType: 'inspection_plan',
          entityId: id,
          after: { versionId, versionNumber: rows[0]!.next },
          reason: body.changeReason,
        });
        return { id: versionId, versionNumber: rows[0]!.next };
      }),
    );
  }

  /** Edita a versão em rascunho (responsáveis e documentos são substituídos quando enviados). */
  @Patch('inspection-plan-versions/:id')
  @RequirePermission(MANAGE)
  updateVersion(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(planVersionUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const version = await this.loadVersion(tx, tenant, id);
      await this.access.lockForInspection(tx, tenant, version.contract_id, MANAGE);
      if (version.status !== 'rascunho') {
        throw new ProblemException(
          'invalidState',
          'Só a versão em rascunho pode ser editada; retire-a da aprovação antes.',
        );
      }
      const startsOn = body.startsOn ?? version.starts_on;
      const endsOn = body.endsOn === undefined ? version.ends_on : body.endsOn;
      if (endsOn && endsOn < startsOn) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'endsOn', message: 'o fim não pode ser antes do início' }],
        });
      }
      const set: SQL[] = [];
      const columns: Record<string, string> = {
        objectives: 'objectives',
        scope: 'scope',
        periodicity: 'periodicity',
        startsOn: 'starts_on',
        endsOn: 'ends_on',
        verificationCriteria: 'verification_criteria',
        risks: 'risks',
        notes: 'notes',
        changeReason: 'change_reason',
      };
      for (const [field, column] of Object.entries(columns)) {
        const value = (body as Record<string, unknown>)[field];
        if (value !== undefined) set.push(sql`${sql.raw(column)} = ${value as string | null}`);
      }
      if (set.length > 0) {
        await tx.execute(sql`
          update contracts.inspection_plan_versions
          set ${sql.join(set, sql`, `)}, updated_by = ${tenant.userId}
          where id = ${id}`);
      }
      if (body.responsibles) await this.replaceResponsibles(tx, tenant, id, body.responsibles);
      if (body.documentIds) {
        await this.replaceDocuments(tx, tenant, version.contract_id, id, body.documentIds);
      }
      await this.audit.record(tx, tenant, {
        action: 'inspection_plan.version_updated',
        entityType: 'inspection_plan_version',
        entityId: id,
        after: body,
      });
      return { id };
    });
  }

  @Post('inspection-plan-versions/:id/submit')
  @RequirePermission(MANAGE)
  submit(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const version = await this.loadVersion(tx, tenant, id);
      await this.access.lockForInspection(tx, tenant, version.contract_id, MANAGE);
      if (version.status !== 'rascunho') {
        throw new ProblemException(
          'invalidState',
          'Só a versão em rascunho é enviada à aprovação.',
        );
      }
      const { rows } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from contracts.inspection_plan_responsibles
        where plan_version_id = ${id}`);
      if (rows[0]!.n === 0) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'responsibles', message: 'informe pelo menos um responsável' }],
        });
      }
      await tx.execute(sql`
        update contracts.inspection_plan_versions
        set status = 'aguardando_aprovacao', submitted_at = now(), submitted_by = ${tenant.userId},
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'inspection_plan.submitted',
        entityType: 'inspection_plan_version',
        entityId: id,
      });
      return { id, status: 'aguardando_aprovacao' };
    });
  }

  /** Retira a versão da aprovação para corrigir (volta ao rascunho). */
  @Post('inspection-plan-versions/:id/withdraw')
  @RequirePermission(MANAGE)
  withdraw(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const version = await this.loadVersion(tx, tenant, id);
      await this.access.lockForInspection(tx, tenant, version.contract_id, MANAGE);
      if (version.status !== 'aguardando_aprovacao') {
        throw new ProblemException('invalidState', 'A versão não está aguardando aprovação.');
      }
      await tx.execute(sql`
        update contracts.inspection_plan_versions
        set status = 'rascunho', submitted_at = null, submitted_by = null,
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'inspection_plan.withdrawn',
        entityType: 'inspection_plan_version',
        entityId: id,
      });
      return { id, status: 'rascunho' };
    });
  }

  /**
   * Decisão do gestor designado. Aprovar substitui a versão vigente, cancela as inspeções ainda
   * agendadas pelo cronograma anterior e agenda as próximas pelo novo.
   */
  @Post('inspection-plan-versions/:id/decision')
  @RequirePermission(APPROVE)
  decide(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(planDecisionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const version = await this.loadVersion(tx, tenant, id);
      const contract = await this.access.lockForInspection(
        tx,
        tenant,
        version.contract_id,
        APPROVE,
        {
          managerOnly: true,
        },
      );
      if (version.status !== 'aguardando_aprovacao') {
        throw new ProblemException('invalidState', 'A versão não está aguardando aprovação.');
      }
      await this.sod.assertDifferentUsers(
        tx,
        'request_vs_approve',
        tenant.userId,
        version.submitted_by_id ?? '',
      );

      if (body.decision === 'reprovar') {
        await tx.execute(sql`
          update contracts.inspection_plan_versions
          set status = 'reprovada', status_reason = ${body.reason!}, decided_at = now(),
            decided_by = ${tenant.userId}, updated_by = ${tenant.userId}
          where id = ${id}`);
        await this.audit.record(tx, tenant, {
          action: 'inspection_plan.rejected',
          entityType: 'inspection_plan_version',
          entityId: id,
          reason: body.reason,
        });
        return { id, status: 'reprovada' as const, scheduled: 0 };
      }

      const plan = await this.loadPlan(tx, tenant, version.plan_id);
      if (plan.status === 'encerrado') {
        throw new ProblemException('invalidState', 'O plano está encerrado.');
      }
      await tx.execute(sql`
        update contracts.inspection_plan_versions
        set status = 'aprovada', status_reason = ${body.reason ?? null}, decided_at = now(),
          decided_by = ${tenant.userId}, updated_by = ${tenant.userId}
        where id = ${id}`);
      if (plan.current_version_id) {
        await tx.execute(sql`
          update contracts.inspection_plan_versions
          set status = 'substituida',
            status_reason = ${`Substituída pela versão ${version.version_number}`},
            updated_by = ${tenant.userId}
          where id = ${plan.current_version_id}`);
      }
      await tx.execute(sql`
        update contracts.inspection_plans
        set status = 'vigente', current_version_id = ${id}, updated_by = ${tenant.userId}
        where id = ${plan.id}`);

      const cancelled = await this.cancelScheduled(
        tx,
        tenant,
        plan.id,
        `Cronograma substituído pela versão ${version.version_number} do plano`,
      );
      const scheduled = await this.scheduleInspections(tx, tenant, plan, version, contract.id);

      await this.audit.record(tx, tenant, {
        action: 'inspection_plan.approved',
        entityType: 'inspection_plan_version',
        entityId: id,
        after: { planId: plan.id, versionNumber: version.version_number, scheduled, cancelled },
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        contract.id,
        'inspection_plan_approved',
        `Plano de fiscalização "${plan.title}" aprovado (versão ${version.version_number})`,
        { planId: plan.id, versionId: id, scheduled, cancelled },
      );
      if (scheduled > 0) {
        await this.timeline.record(
          tx,
          tenant,
          contract.id,
          'inspection_scheduled',
          `${scheduled} ${scheduled === 1 ? 'inspeção agendada' : 'inspeções agendadas'} pelo cronograma do plano (${PERIODICITIES[version.periodicity].toLowerCase()})`,
          { planId: plan.id, versionId: id, count: scheduled },
        );
      }
      return { id, status: 'aprovada' as const, scheduled, cancelled };
    });
  }

  /** Encerra o plano e cancela as inspeções que ele ainda tinha agendadas. */
  @Post('inspection-plans/:id/close')
  @RequirePermission(APPROVE)
  close(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const plan = await this.loadPlan(tx, tenant, id);
      await this.access.lockForInspection(tx, tenant, plan.contract_id, APPROVE, {
        managerOnly: true,
      });
      if (plan.status === 'encerrado') {
        throw new ProblemException('invalidState', 'O plano já está encerrado.');
      }
      if (plan.open_version_status === 'aguardando_aprovacao') {
        throw new ProblemException(
          'invalidState',
          'Há uma versão aguardando aprovação; decida sobre ela antes de encerrar o plano.',
        );
      }
      await tx.execute(sql`
        update contracts.inspection_plans
        set status = 'encerrado', status_reason = ${body.reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      const cancelled = await this.cancelScheduled(
        tx,
        tenant,
        id,
        `Plano de fiscalização encerrado: ${body.reason}`,
      );
      await this.audit.record(tx, tenant, {
        action: 'inspection_plan.closed',
        entityType: 'inspection_plan',
        entityId: id,
        after: { cancelled },
        reason: body.reason,
      });
      return { id, status: 'encerrado', cancelled };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async loadPlan(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<PlanRow> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<PlanRow>(sql`
      select ${PLAN_COLUMNS} ${PLAN_JOINS}
      where p.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Plano de fiscalização não encontrado.');
    return rows[0];
  }

  private async loadVersion(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<VersionRow & { contract_id: string }> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<VersionRow & { contract_id: string }>(sql`
      select pv.*, pv.submitted_by as submitted_by_id, p.contract_id,
        pv.starts_on::text as starts_on, pv.ends_on::text as ends_on
      from contracts.inspection_plan_versions pv
      join contracts.inspection_plans p on p.tenant_id = pv.tenant_id and p.id = pv.plan_id
      join contracts.contracts c on c.tenant_id = p.tenant_id and c.id = p.contract_id
      where pv.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Versão do plano não encontrada.');
    return rows[0];
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<PlanDetail> {
    const plan = await this.loadPlan(tx, tenant, id);
    const { rows } = await tx.execute<VersionRow>(sql`
      select pv.id, pv.plan_id, pv.version_number, pv.status, pv.status_reason, pv.objectives,
        pv.scope, pv.periodicity, pv.starts_on::text as starts_on, pv.ends_on::text as ends_on,
        pv.verification_criteria, pv.risks, pv.notes, pv.change_reason, pv.submitted_at,
        su.full_name as submitted_by, pv.submitted_by as submitted_by_id, pv.decided_at,
        du.full_name as decided_by, pv.created_at
      from contracts.inspection_plan_versions pv
      left join core.users su on su.id = pv.submitted_by
      left join core.users du on du.id = pv.decided_by
      where pv.plan_id = ${id}
      order by pv.version_number desc`);
    const ids = rows.map((r) => r.id);
    const responsibles = ids.length
      ? (
          await tx.execute<{
            plan_version_id: string;
            membership_id: string;
            name: string;
            responsibility: string;
          }>(sql`
            select r.plan_version_id, r.membership_id, u.full_name as name, r.responsibility
            from contracts.inspection_plan_responsibles r
            join core.memberships m on m.tenant_id = r.tenant_id and m.id = r.membership_id
            join core.users u on u.id = m.user_id
            where r.plan_version_id = any(${uuidList(ids)})
            order by u.full_name`)
        ).rows
      : [];
    const documents = ids.length
      ? (
          await tx.execute<{
            plan_version_id: string;
            id: string;
            title: string;
            kind: string;
          }>(sql`
            select pd.plan_version_id, d.id, d.title, d.kind
            from contracts.inspection_plan_documents pd
            join contracts.contract_documents d on d.tenant_id = pd.tenant_id and d.id = pd.document_id
            where pd.plan_version_id = any(${uuidList(ids)})
            order by d.title`)
        ).rows
      : [];
    const versions: PlanVersion[] = rows.map((r) => ({
      id: r.id,
      versionNumber: r.version_number,
      status: r.status,
      statusReason: r.status_reason,
      objectives: r.objectives,
      scope: r.scope,
      periodicity: r.periodicity,
      startsOn: r.starts_on,
      endsOn: r.ends_on,
      verificationCriteria: r.verification_criteria,
      risks: r.risks,
      notes: r.notes,
      changeReason: r.change_reason,
      responsibles: responsibles
        .filter((x) => x.plan_version_id === r.id)
        .map((x) => ({
          membershipId: x.membership_id,
          name: x.name,
          responsibility: x.responsibility,
        })),
      documents: documents
        .filter((x) => x.plan_version_id === r.id)
        .map((x) => ({ id: x.id, title: x.title, kind: x.kind })),
      submittedAt: iso(r.submitted_at),
      submittedBy: r.submitted_by,
      decidedAt: iso(r.decided_at),
      decidedBy: r.decided_by,
      createdAt: new Date(r.created_at).toISOString(),
    }));
    return { ...toSummary(plan), statusReason: plan.status_reason, versions };
  }

  private async insertVersion(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    planId: string,
    versionNumber: number,
    body: PlanVersionInput,
    changeReason: string | null,
  ): Promise<string> {
    let versionId: string;
    try {
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.inspection_plan_versions
          (tenant_id, plan_id, version_number, objectives, scope, periodicity, starts_on, ends_on,
           verification_criteria, risks, notes, change_reason, created_by, updated_by)
        values (${tenant.tenantId}, ${planId}, ${versionNumber}, ${body.objectives}, ${body.scope},
          ${body.periodicity}, ${body.startsOn}, ${body.endsOn ?? null},
          ${body.verificationCriteria ?? null}, ${body.risks ?? null}, ${body.notes ?? null},
          ${changeReason}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      versionId = rows[0]!.id;
    } catch (error) {
      if (isUniqueViolation(error, 'inspection_plan_versions_open_key')) {
        throw new ProblemException(
          'invalidState',
          'Já existe uma versão em elaboração ou aguardando aprovação neste plano.',
        );
      }
      throw error;
    }
    await this.replaceResponsibles(tx, tenant, versionId, body.responsibles);
    await this.replaceDocuments(tx, tenant, contractId, versionId, body.documentIds);
    return versionId;
  }

  private async replaceResponsibles(
    tx: Transaction,
    tenant: TenantRequestContext,
    versionId: string,
    responsibles: { membershipId: string; responsibility: string }[],
  ): Promise<void> {
    if (responsibles.length > 0) {
      const { rows } = await tx.execute<{ id: string }>(sql`
        select id from core.memberships
        where id = any(${uuidList(responsibles.map((r) => r.membershipId))}) and status = 'active'`);
      const found = new Set(rows.map((r) => r.id));
      const missing = responsibles.findIndex((r) => !found.has(r.membershipId));
      if (missing >= 0) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [
            { field: `responsibles.${missing}.membershipId`, message: 'servidor não encontrado' },
          ],
        });
      }
    }
    await tx.execute(
      sql`delete from contracts.inspection_plan_responsibles where plan_version_id = ${versionId}`,
    );
    for (const r of responsibles) {
      await tx.execute(sql`
        insert into contracts.inspection_plan_responsibles
          (tenant_id, plan_version_id, membership_id, responsibility)
        values (${tenant.tenantId}, ${versionId}, ${r.membershipId}, ${r.responsibility})`);
    }
  }

  private async replaceDocuments(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    versionId: string,
    documentIds: string[],
  ): Promise<void> {
    const unique = [...new Set(documentIds)];
    if (unique.length > 0) {
      const { rows } = await tx.execute<{ id: string }>(sql`
        select id from contracts.contract_documents
        where id = any(${uuidList(unique)}) and contract_id = ${contractId}
          and status = 'current' and deleted_at is null`);
      if (rows.length !== unique.length) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'documentIds', message: 'documento não encontrado neste contrato' }],
        });
      }
    }
    await tx.execute(
      sql`delete from contracts.inspection_plan_documents where plan_version_id = ${versionId}`,
    );
    for (const documentId of unique) {
      await tx.execute(sql`
        insert into contracts.inspection_plan_documents (tenant_id, plan_version_id, document_id)
        values (${tenant.tenantId}, ${versionId}, ${documentId})`);
    }
  }

  /** Cancela as inspeções do plano que ainda não começaram. */
  private async cancelScheduled(
    tx: Transaction,
    tenant: TenantRequestContext,
    planId: string,
    reason: string,
  ): Promise<number> {
    const { rows } = await tx.execute<{ id: string }>(sql`
      update contracts.inspections
      set status = 'cancelada', status_reason = ${reason}, updated_by = ${tenant.userId}
      where plan_id = ${planId} and status = 'agendada'
      returning id`);
    return rows.length;
  }

  /** Agenda as próximas inspeções pelo cronograma da versão aprovada (09h, horário de Brasília). */
  private async scheduleInspections(
    tx: Transaction,
    tenant: TenantRequestContext,
    plan: PlanRow,
    version: VersionRow,
    contractId: string,
  ): Promise<number> {
    const { rows: c } = await tx.execute<{ ends_on: string }>(
      sql`select ends_on::text as ends_on from contracts.contracts where id = ${contractId}`,
    );
    const dates = scheduleDates({
      periodicity: version.periodicity,
      startsOn: version.starts_on,
      endsOn: version.ends_on,
      contractEndsOn: c[0]!.ends_on,
      today: await todayLocal(tx),
    });
    if (dates.length === 0) return 0;
    const { rows: resp } = await tx.execute<{ membership_id: string }>(sql`
      select membership_id from contracts.inspection_plan_responsibles
      where plan_version_id = ${version.id}
      order by membership_id limit 1`);
    const responsible = resp[0]?.membership_id;
    if (!responsible) return 0;
    const objective = `Inspeção periódica prevista no plano "${plan.title}" (versão ${version.version_number})`;
    for (const date of dates) {
      await tx.execute(sql`
        insert into contracts.inspections
          (tenant_id, contract_id, plan_id, plan_version_id, kind, scheduled_start,
           responsible_membership_id, objective, created_by, updated_by)
        values (${tenant.tenantId}, ${contractId}, ${plan.id}, ${version.id}, 'periodica',
          (${date}::date + time '09:00') at time zone 'America/Sao_Paulo',
          ${responsible}, ${objective}, ${tenant.userId}, ${tenant.userId})`);
    }
    return dates.length;
  }
}
