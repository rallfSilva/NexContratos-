import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  CHANGE_OPEN_STATUSES,
  costSheetCompareQuerySchema,
  costSheetInputSchema,
  costSheetUpdateSchema,
  costSheetVersionInputSchema,
  costSheetVersionUpdateSchema,
  repactuationInputSchema,
  type ChangeStatus,
  type ChangeTrack,
  type CostSheet,
  type CostSheetComparison,
  type CostSheetLineInput,
  type CostSheetVersionDetail,
  type CostSheetVersionSummary,
  type RepactuationCategory,
  type RepactuationInput,
  type RepactuationResult,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { br } from '../finance/shared';
import { iso } from '../inspection/record-history';
import { CHANGE_READ, TRACK_PERMISSION, changeGuard, preclusionWarning } from './shared';

const REPACT = TRACK_PERMISSION.repactuacao;
const REBAL = TRACK_PERMISSION.reequilibrio;
const SHEET_TRACKS: ChangeTrack[] = ['repactuacao', 'reequilibrio'];

interface SheetRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  category: string;
  cbo_code: string | null;
  positions: string;
  workload: string | null;
  collective_agreement: string | null;
  agreement_registration: string | null;
  base_month: number | null;
  active: boolean;
  item_id: string | null;
  item_description: string | null;
  item_unit: string | null;
  item_price: string | null;
}

interface VersionRow extends Record<string, unknown> {
  id: string;
  sheet_id: string;
  contract_id: string;
  version: number;
  kind: CostSheetVersionSummary['kind'];
  status: CostSheetVersionSummary['status'];
  change_id: string | null;
  change_number: string | null;
  change_status: ChangeStatus | null;
  reference_date: string;
  agreement_valid_from: string | null;
  agreement_valid_to: string | null;
  notes: string | null;
  file_id: string | null;
  monthly_per_position: string;
  monthly_total: string;
  labor_per_position: string;
  supplies_per_position: string;
  created_at: Date;
}

const VERSION_SELECT = sql`
  select sv.id, sv.sheet_id, sv.contract_id, sv.version, sv.kind, sv.status, sv.change_id,
    case when ch.id is null then null else ch.number || '/' || ch.year end as change_number,
    ch.status as change_status, sv.reference_date::text, sv.agreement_valid_from::text,
    sv.agreement_valid_to::text, sv.notes, sv.file_id, t.monthly_per_position::text,
    t.monthly_total::text, t.labor_per_position::text, t.supplies_per_position::text,
    sv.created_at
  from contracts.cost_sheet_versions sv
  join contracts.cost_sheet_version_totals t on t.tenant_id = sv.tenant_id and t.version_id = sv.id
  left join contracts.contract_changes ch on ch.tenant_id = sv.tenant_id and ch.id = sv.change_id`;

const toVersion = (r: VersionRow): CostSheetVersionSummary => ({
  id: r.id,
  version: r.version,
  kind: r.kind,
  status: r.status,
  changeId: r.change_id,
  changeNumber: r.change_number,
  referenceDate: r.reference_date,
  agreementValidFrom: r.agreement_valid_from,
  agreementValidTo: r.agreement_valid_to,
  monthlyPerPosition: r.monthly_per_position,
  monthlyTotal: r.monthly_total,
  laborPerPosition: r.labor_per_position,
  suppliesPerPosition: r.supplies_per_position,
  createdAt: iso(r.created_at)!,
});

const SHEET_SELECT = sql`
  select s.id, s.contract_id, s.category, s.cbo_code, s.positions::text, s.workload,
    s.collective_agreement, s.agreement_registration, s.base_month, s.active,
    ci.id as item_id, ci.description as item_description, ci.unit as item_unit,
    contracts.item_price_on(ci.tenant_id, ci.id, current_date)::numeric(18, 4)::text as item_price
  from contracts.cost_sheets s
  join contracts.contracts c on c.tenant_id = s.tenant_id and c.id = s.contract_id
  left join contracts.contract_items ci on ci.tenant_id = s.tenant_id and ci.id = s.contract_item_id`;

interface ChangeRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  track: ChangeTrack;
  status: ChangeStatus;
  requested_on: string;
  events_start_on: string | null;
  contract_ends_on: string;
}

/** Diferença entre dois valores como texto com duas casas (aritmética em centavos). */
const diff = (a: string | null, b: string | null) =>
  ((Math.round(Number(a ?? 0) * 100) - Math.round(Number(b ?? 0) * 100)) / 100).toFixed(2);

/**
 * Planilhas de custo por categoria profissional, versionadas (original, proposta, analisada e
 * aprovada), e o cálculo da repactuação e do reequilíbrio a partir delas (fase 07, entrega 5).
 * Versão fechada não muda: a correção é uma nova versão.
 */
@ApiTags('Alterações contratuais')
@Controller({ version: '1' })
@RequireModule('contracts.amendments')
export class CostSheetsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
  ) {}

  @Get('contracts/:id/cost-sheets')
  @RequirePermission(CHANGE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<{ items: CostSheet[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, contractId);
      const { rows } = await tx.execute<SheetRow>(
        sql`${SHEET_SELECT} where s.contract_id = ${contractId} order by s.active desc, s.category`,
      );
      const { rows: versions } = await tx.execute<VersionRow>(
        sql`${VERSION_SELECT} where sv.contract_id = ${contractId} order by sv.version`,
      );
      return {
        items: rows.map((r) =>
          this.toSheet(
            r,
            versions.filter((v) => v.sheet_id === r.id),
          ),
        ),
      };
    });
  }

  @Post('contracts/:id/cost-sheets')
  @RequirePermission(CHANGE_READ)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(costSheetInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.lockSheetWrite(tx, tenant, contractId);
      if (body.contractItemId) await this.assertItem(tx, contractId, body.contractItemId);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.cost_sheets
          (tenant_id, contract_id, category, cbo_code, positions, workload, collective_agreement,
           agreement_registration, base_month, contract_item_id, created_by, updated_by)
        values (${tenant.tenantId}, ${contractId}, ${body.category}, ${body.cboCode ?? null},
          ${body.positions}, ${body.workload ?? null}, ${body.collectiveAgreement ?? null},
          ${body.agreementRegistration ?? null}, ${body.baseMonth ?? null},
          ${body.contractItemId ?? null}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      await this.audit.record(tx, tenant, {
        action: 'cost_sheet.created',
        entityType: 'cost_sheet',
        entityId: rows[0]!.id,
        after: { contractId, ...body },
      });
      return { id: rows[0]!.id };
    });
  }

  @Patch('cost-sheets/:id')
  @RequirePermission(CHANGE_READ)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(costSheetUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const sheet = await this.loadSheet(tx, tenant, id);
      await this.lockSheetWrite(tx, tenant, sheet.contract_id);
      if (body.contractItemId) await this.assertItem(tx, sheet.contract_id, body.contractItemId);
      const columns: Record<string, string> = {
        category: 'category',
        cboCode: 'cbo_code',
        positions: 'positions',
        workload: 'workload',
        collectiveAgreement: 'collective_agreement',
        agreementRegistration: 'agreement_registration',
        baseMonth: 'base_month',
        contractItemId: 'contract_item_id',
        active: 'active',
      };
      const fields = Object.keys(columns).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await tx.execute(sql`
          update contracts.cost_sheets set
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
      await this.audit.record(tx, tenant, {
        action: 'cost_sheet.updated',
        entityType: 'cost_sheet',
        entityId: id,
        after: body,
      });
      return { id };
    });
  }

  @Get('cost-sheet-versions/:id')
  @RequirePermission(CHANGE_READ)
  version(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CostSheetVersionDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadVersionDetail(tx, tenant, id));
  }

  @Post('cost-sheets/:id/versions')
  @RequirePermission(CHANGE_READ)
  createVersion(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) sheetId: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(costSheetVersionInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const sheet = await this.loadSheet(tx, tenant, sheetId);
      if (body.kind === 'original') {
        await this.lockSheetWrite(tx, tenant, sheet.contract_id);
        const { rows } = await tx.execute(sql`
          select 1 from contracts.cost_sheet_versions where sheet_id = ${sheetId} and kind = 'original'`);
        if (rows[0]) fieldError('kind', 'a planilha já tem a versão original');
        if (body.changeId) fieldError('changeId', 'a versão original não se liga a pedido');
      } else {
        const ch = await this.loadChange(tx, tenant, body.changeId!);
        if (ch.contract_id !== sheet.contract_id) {
          fieldError('changeId', 'o pedido é de outro contrato');
        }
        if (!SHEET_TRACKS.includes(ch.track)) {
          fieldError('changeId', 'planilha de custos vale para repactuação e reequilíbrio');
        }
        if (!CHANGE_OPEN_STATUSES.includes(ch.status)) {
          throw new ProblemException(
            'invalidState',
            'Depois da decisão, as planilhas do pedido não mudam.',
          );
        }
        await this.access.lockForWrite(tx, tenant, sheet.contract_id, TRACK_PERMISSION[ch.track]);
      }
      let lines: CostSheetLineInput[] = body.lines ?? [];
      if (body.copyFromVersionId && !body.lines) {
        const { rows } = await tx.execute<{
          module: string;
          component: string;
          kind: CostSheetLineInput['kind'];
          amount: string;
          percentage: string | null;
          base_note: string | null;
        }>(sql`
          select l.module, l.component, l.kind, l.amount::text, l.percentage::text, l.base_note
          from contracts.cost_sheet_lines l
          join contracts.cost_sheet_versions sv on sv.tenant_id = l.tenant_id and sv.id = l.version_id
          where sv.id = ${body.copyFromVersionId} and sv.sheet_id = ${sheetId}
          order by l.position`);
        if (rows.length === 0) {
          fieldError('copyFromVersionId', 'versão de origem inexistente ou sem rubricas');
        }
        lines = rows.map((r) => ({
          module: r.module,
          component: r.component,
          kind: r.kind,
          amount: r.amount,
          percentage: r.percentage,
          baseNote: r.base_note,
        }));
      }
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.cost_sheet_versions
          (tenant_id, contract_id, sheet_id, version, kind, change_id, reference_date,
           agreement_valid_from, agreement_valid_to, notes, file_id, created_by, updated_by)
        select ${tenant.tenantId}, ${sheet.contract_id}, ${sheetId},
          coalesce(max(version), 0) + 1, ${body.kind}, ${body.changeId ?? null},
          ${body.referenceDate}, ${body.agreementValidFrom ?? null}, ${body.agreementValidTo ?? null},
          ${body.notes ?? null}, ${body.fileId ?? null}, ${tenant.userId}, ${tenant.userId}
        from contracts.cost_sheet_versions where sheet_id = ${sheetId}
        returning id`);
      const id = rows[0]!.id;
      await this.insertLines(tx, tenant, sheet.contract_id, id, lines);
      await this.audit.record(tx, tenant, {
        action: 'cost_sheet_version.created',
        entityType: 'cost_sheet',
        entityId: sheetId,
        after: { versionId: id, kind: body.kind, changeId: body.changeId, lines: lines.length },
      });
      return { id };
    });
  }

  @Patch('cost-sheet-versions/:id')
  @RequirePermission(CHANGE_READ)
  updateVersion(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(costSheetVersionUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.lockVersionWrite(tx, tenant, id);
      const columns: Record<string, string> = {
        referenceDate: 'reference_date',
        agreementValidFrom: 'agreement_valid_from',
        agreementValidTo: 'agreement_valid_to',
        notes: 'notes',
        fileId: 'file_id',
      };
      const fields = Object.keys(columns).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await changeGuard(
          tx.execute(sql`
            update contracts.cost_sheet_versions set
              ${sql.join(
                fields.map(
                  (k) =>
                    sql`${sql.raw(columns[k]!)} = ${(body as Record<string, unknown>)[k] as string}`,
                ),
                sql`, `,
              )},
              updated_by = ${tenant.userId}
            where id = ${id}`),
        );
      }
      if (body.lines) {
        await tx.execute(sql`delete from contracts.cost_sheet_lines where version_id = ${id}`);
        await this.insertLines(tx, tenant, v.contract_id, id, body.lines);
      }
      await this.audit.record(tx, tenant, {
        action: 'cost_sheet_version.updated',
        entityType: 'cost_sheet',
        entityId: v.sheet_id,
        after: { versionId: id, ...body, lines: body.lines?.length },
      });
      return { id };
    });
  }

  /** Fecha a versão: daí em diante ela só é lida (a correção é uma nova versão). */
  @Post('cost-sheet-versions/:id/close')
  @RequirePermission(CHANGE_READ)
  close(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.lockVersionWrite(tx, tenant, id);
      const { rows } = await tx.execute(
        sql`select 1 from contracts.cost_sheet_lines where version_id = ${id} limit 1`,
      );
      if (!rows[0]) {
        throw new ProblemException('invalidState', 'A versão não tem rubricas para fechar.');
      }
      await changeGuard(
        tx.execute(sql`
          update contracts.cost_sheet_versions set status = 'fechada', updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'cost_sheet_version.closed',
        entityType: 'cost_sheet',
        entityId: v.sheet_id,
        after: { versionId: id },
      });
      return { id };
    });
  }

  @Get('cost-sheets/:id/compare')
  @RequirePermission(CHANGE_READ)
  compare(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) sheetId: string,
    @Query() rawQuery: unknown,
  ): Promise<CostSheetComparison> {
    const q = parseQuery(costSheetCompareQuerySchema, rawQuery);
    return this.tenantDb.run(tenant, async (tx) => {
      const sheet = await this.loadSheet(tx, tenant, sheetId);
      const { rows: versions } = await tx.execute<VersionRow>(
        sql`${VERSION_SELECT} where sv.sheet_id = ${sheetId} and sv.id in (${q.from}, ${q.to})`,
      );
      const from = versions.find((v) => v.id === q.from);
      const to = versions.find((v) => v.id === q.to);
      if (!from || !to) throw new ProblemException('notFound', 'Versão não encontrada.');
      const { rows } = await tx.execute<{
        module: string;
        component: string;
        kind: CostSheetComparison['lines'][number]['kind'];
        a: string | null;
        b: string | null;
        variation: string | null;
      }>(sql`
        with a as (
          select module, component, kind, min(position) as position, sum(amount) as amount
          from contracts.cost_sheet_lines where version_id = ${q.from} group by 1, 2, 3
        ), b as (
          select module, component, kind, min(position) as position, sum(amount) as amount
          from contracts.cost_sheet_lines where version_id = ${q.to} group by 1, 2, 3
        )
        select coalesce(b.module, a.module) as module, coalesce(b.component, a.component) as component,
          coalesce(b.kind, a.kind) as kind, a.amount::text as a, b.amount::text as b,
          case when coalesce(a.amount, 0) = 0 then null
            else round((coalesce(b.amount, 0) - a.amount) / a.amount * 100, 4)::text end as variation
        from a full join b on b.module = a.module and b.component = a.component and b.kind = a.kind
        order by coalesce(b.position, a.position + 10000)`);
      const lines = rows.map((r) => ({
        module: r.module,
        component: r.component,
        kind: r.kind,
        from: r.a,
        to: r.b,
        difference: diff(r.b, r.a),
        variation: r.variation,
      }));
      const fromS = toVersion(from);
      const toS = toVersion(to);
      const labor = diff(toS.laborPerPosition, fromS.laborPerPosition);
      const supplies = diff(toS.suppliesPerPosition, fromS.suppliesPerPosition);
      const perPosition = diff(toS.monthlyPerPosition, fromS.monthlyPerPosition);
      return {
        sheetId,
        category: sheet.category,
        positions: sheet.positions,
        from: fromS,
        to: toS,
        lines,
        laborDifference: labor,
        suppliesDifference: supplies,
        otherDifference: diff(diff(perPosition, labor), supplies),
        monthlyPerPositionDifference: perPosition,
        monthlyTotalDifference: diff(toS.monthlyTotal, fromS.monthlyTotal),
      };
    });
  }

  @Get('contract-changes/:id/repactuation')
  @RequirePermission(CHANGE_READ)
  repactuation(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('effectsOn') effectsOn?: string,
  ): Promise<RepactuationResult> {
    return this.tenantDb.run(tenant, async (tx) => {
      const ch = await this.loadChange(tx, tenant, id);
      const on = effectsOn && /^\d{4}-\d{2}-\d{2}$/.test(effectsOn) ? effectsOn : undefined;
      return this.calculate(tx, ch, { effectsOn: on ?? (await this.defaultEffects(tx, ch)) });
    });
  }

  /**
   * Grava o resultado no pedido: cada categoria vira uma linha (preço do item ligado à planilha,
   * ou valor), com o solicitado e o analisado. A autoridade decide sobre essas linhas.
   */
  @Put('contract-changes/:id/repactuation')
  @RequirePermission(CHANGE_READ)
  save(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<RepactuationResult> {
    const body = parseBody(repactuationInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadChange(tx, tenant, id);
      if (!SHEET_TRACKS.includes(before.track)) {
        throw new ProblemException(
          'invalidState',
          'O cálculo por planilha vale para repactuação e reequilíbrio.',
        );
      }
      await this.access.lockForWrite(
        tx,
        tenant,
        before.contract_id,
        TRACK_PERMISSION[before.track],
      );
      await tx.execute(sql`select 1 from contracts.contract_changes where id = ${id} for update`);
      const ch = await this.loadChange(tx, tenant, id);
      if (!CHANGE_OPEN_STATUSES.includes(ch.status)) {
        throw new ProblemException('invalidState', 'Depois da decisão, o cálculo não muda.');
      }
      const result = await this.calculate(tx, ch, body);
      if (result.categories.length === 0) {
        throw new ProblemException(
          'invalidState',
          'Nenhuma planilha de custos está ligada ao pedido.',
        );
      }
      await changeGuard(
        tx.execute(sql`delete from contracts.contract_change_lines where change_id = ${id}`),
      );
      const kind = ch.track === 'repactuacao' ? 'Repactuação' : 'Reequilíbrio';
      let position = 0;
      for (const c of result.categories) {
        if (Number(c.requestedAmount) === 0 && !c.unitPriceAfter) continue;
        position += 1;
        const label = `${kind}: ${c.category} (${c.positions} posto(s))`;
        const analyzed = c.analyzedAmount ? c.analyzedAmount.replace('-', '') : null;
        if (c.contractItemId && c.unitPriceAfter) {
          await changeGuard(
            tx.execute(sql`
              insert into contracts.contract_change_lines
                (tenant_id, contract_id, change_id, position, nature, contract_item_id,
                 unit_price_after, effects_on, description, requested_amount, analyzed_amount,
                 created_by, updated_by)
              values (${tenant.tenantId}, ${ch.contract_id}, ${id}, ${position}, 'preco',
                ${c.contractItemId}, ${c.unitPriceAfter}, ${result.effectsOn}, ${label},
                ${c.requestedAmount.replace('-', '')}, ${analyzed}, ${tenant.userId},
                ${tenant.userId})`),
          );
        } else {
          await changeGuard(
            tx.execute(sql`
              insert into contracts.contract_change_lines
                (tenant_id, contract_id, change_id, position, nature, direction, effects_on,
                 description, requested_amount, analyzed_amount, created_by, updated_by)
              values (${tenant.tenantId}, ${ch.contract_id}, ${id}, ${position}, 'valor',
                ${Number(c.requestedAmount) < 0 ? 'supressao' : 'acrescimo'}, ${result.effectsOn},
                ${label}, ${c.requestedAmount.replace('-', '')}, ${analyzed}, ${tenant.userId},
                ${tenant.userId})`),
          );
        }
      }
      await changeGuard(
        tx.execute(sql`
          update contracts.contract_changes
          set requested_amount = ${result.requestedAmount.replace('-', '')},
            analyzed_amount = ${result.analyzedAmount?.replace('-', '') ?? null},
            effects_start_on = ${result.effectsOn}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'contract_change.cost_sheets_applied',
        entityType: 'contract_change',
        entityId: id,
        after: {
          effectsOn: result.effectsOn,
          requestedAmount: result.requestedAmount,
          analyzedAmount: result.analyzedAmount,
          justification: body.justification,
        },
      });
      return result;
    });
  }

  // -----------------------------------------------------------------------------------------

  private toSheet(r: SheetRow, versions: VersionRow[]): CostSheet {
    return {
      id: r.id,
      contractId: r.contract_id,
      category: r.category,
      cboCode: r.cbo_code,
      positions: r.positions,
      workload: r.workload,
      collectiveAgreement: r.collective_agreement,
      agreementRegistration: r.agreement_registration,
      baseMonth: r.base_month,
      contractItem: r.item_id
        ? {
            id: r.item_id,
            description: r.item_description!,
            unit: r.item_unit!,
            unitPrice: r.item_price!,
          }
        : null,
      active: r.active,
      versions: versions.map(toVersion),
    };
  }

  /** Quem conduz repactuação ou reequilíbrio no órgão do contrato edita as planilhas. */
  private async lockSheetWrite(tx: Transaction, tenant: TenantRequestContext, contractId: string) {
    const perms = await this.access.permissions(tx, tenant);
    const permission = perms.has(REPACT) ? REPACT : perms.has(REBAL) ? REBAL : null;
    if (!permission) {
      await this.access.findVisible(tx, tenant, contractId);
      throw new ProblemException('permissionDenied', undefined, { permission: REPACT });
    }
    return this.access.lockForWrite(tx, tenant, contractId, permission);
  }

  private async lockVersionWrite(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.loadVersionRow(tx, tenant, id);
    if (v.change_id) {
      const ch = await this.loadChange(tx, tenant, v.change_id);
      await this.access.lockForWrite(tx, tenant, v.contract_id, TRACK_PERMISSION[ch.track]);
    } else {
      await this.lockSheetWrite(tx, tenant, v.contract_id);
    }
    const { rows } = await tx.execute<{ status: string }>(
      sql`select status from contracts.cost_sheet_versions where id = ${id} for update`,
    );
    if (rows[0]!.status !== 'rascunho') {
      throw new ProblemException(
        'invalidState',
        'Versão fechada não muda: registre uma nova versão.',
      );
    }
    return v;
  }

  private async assertItem(tx: Transaction, contractId: string, itemId: string) {
    const { rows } = await tx.execute(sql`
      select 1 from contracts.contract_items where id = ${itemId} and contract_id = ${contractId}`);
    if (!rows[0]) fieldError('contractItemId', 'item inexistente neste contrato');
  }

  private async insertLines(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    versionId: string,
    lines: CostSheetLineInput[],
  ) {
    let position = 0;
    for (const l of lines) {
      position += 1;
      await changeGuard(
        tx.execute(sql`
          insert into contracts.cost_sheet_lines
            (tenant_id, contract_id, version_id, position, module, component, kind, amount,
             percentage, base_note, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${versionId}, ${position}, ${l.module},
            ${l.component}, ${l.kind}, ${l.amount}, ${l.percentage ?? null}, ${l.baseNote ?? null},
            ${tenant.userId}, ${tenant.userId})`),
      );
    }
  }

  private async loadSheet(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<SheetRow>(
      sql`${SHEET_SELECT} where s.id = ${id} and c.deleted_at is null and ${v.where}`,
    );
    if (!rows[0]) throw new ProblemException('notFound', 'Planilha não encontrada.');
    return rows[0];
  }

  private async loadVersionRow(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const vis = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<VersionRow>(sql`
      ${VERSION_SELECT}
      join contracts.contracts c on c.tenant_id = sv.tenant_id and c.id = sv.contract_id
      where sv.id = ${id} and c.deleted_at is null and ${vis.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Versão não encontrada.');
    return rows[0];
  }

  private async loadVersionDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<CostSheetVersionDetail> {
    const v = await this.loadVersionRow(tx, tenant, id);
    const sheet = await this.loadSheet(tx, tenant, v.sheet_id);
    const { rows } = await tx.execute<{
      id: string;
      position: number;
      module: string;
      component: string;
      kind: CostSheetVersionDetail['lines'][number]['kind'];
      amount: string;
      percentage: string | null;
      base_note: string | null;
    }>(sql`
      select id, position, module, component, kind, amount::text, percentage::text, base_note
      from contracts.cost_sheet_lines where version_id = ${id} order by position`);
    return {
      ...toVersion(v),
      sheetId: v.sheet_id,
      contractId: v.contract_id,
      category: sheet.category,
      positions: sheet.positions,
      notes: v.notes,
      fileId: v.file_id,
      lines: rows.map((r) => ({
        id: r.id,
        position: r.position,
        module: r.module,
        component: r.component,
        kind: r.kind,
        amount: r.amount,
        percentage: r.percentage,
        baseNote: r.base_note,
      })),
    };
  }

  private async loadChange(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ChangeRow> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<ChangeRow>(sql`
      select ch.id, ch.contract_id, ch.track, ch.status, ch.requested_on::text,
        ch.events_start_on::text, c.ends_on::text as contract_ends_on
      from contracts.contract_changes ch
      join contracts.contracts c on c.tenant_id = ch.tenant_id and c.id = ch.contract_id
      where ch.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Pedido de alteração não encontrado.');
    return rows[0];
  }

  /** Efeitos padrão: início da vigência da convenção proposta, ou a data do pedido. */
  private async defaultEffects(tx: Transaction, ch: ChangeRow): Promise<string> {
    const { rows } = await tx.execute<{ d: string | null }>(sql`
      select min(agreement_valid_from)::text as d from contracts.cost_sheet_versions
      where change_id = ${ch.id}`);
    return rows[0]?.d ?? ch.requested_on;
  }

  private async calculate(
    tx: Transaction,
    ch: ChangeRow,
    body: RepactuationInput,
  ): Promise<RepactuationResult> {
    if (!SHEET_TRACKS.includes(ch.track)) {
      throw new ProblemException(
        'invalidState',
        'O cálculo por planilha vale para repactuação e reequilíbrio.',
      );
    }
    const warnings: string[] = [];
    const { rows: versions } = await tx.execute<VersionRow>(sql`
      ${VERSION_SELECT}
      where sv.sheet_id in (
        select sheet_id from contracts.cost_sheet_versions where change_id = ${ch.id})
      order by sv.version`);
    const sheetIds = [...new Set(versions.map((v) => v.sheet_id))];
    const { rows: m } = await tx.execute<{ months: string }>(sql`
      select case when ${ch.contract_ends_on}::date < ${body.effectsOn}::date then '0.00'
        else round(
          extract(year from a) * 12 + extract(month from a) + extract(day from a) / 30.0, 2
        )::text end as months
      from (select age(${ch.contract_ends_on}::date + 1, ${body.effectsOn}::date) as a) x`);
    const remainingMonths = m[0]!.months;

    const categories: RepactuationCategory[] = [];
    let earliestAgreement: string | null = null;
    for (const sheetId of sheetIds) {
      const all = versions.filter((v) => v.sheet_id === sheetId);
      const mine = all.filter((v) => v.change_id === ch.id);
      const latest = (kind: string) => mine.filter((v) => v.kind === kind).at(-1) ?? null;
      const base = all
        .filter(
          (v) =>
            v.status === 'fechada' &&
            (v.kind === 'original' ||
              (v.kind === 'aprovada' &&
                v.change_id !== ch.id &&
                ['formalizada', 'encerrada'].includes(v.change_status ?? ''))),
        )
        .at(-1);
      const { rows: sh } = await tx.execute<SheetRow>(sql`${SHEET_SELECT} where s.id = ${sheetId}`);
      const sheet = sh[0]!;
      if (!base) {
        throw new ProblemException(
          'invalidState',
          `A planilha de "${sheet.category}" não tem versão de partida fechada (original ou aprovada em procedimento formalizado).`,
        );
      }
      const proposed = latest('proposta');
      const analyzed = latest('analisada');
      const approved = latest('aprovada');
      const advanced = approved ?? analyzed ?? proposed;
      if (!advanced) continue;
      for (const v of [proposed, analyzed, approved]) {
        if (v && v.status === 'rascunho') {
          warnings.push(
            `A versão ${v.version} (${sheet.category}) ainda está em rascunho: feche-a antes da decisão.`,
          );
        }
      }

      if (ch.track === 'repactuacao') {
        const agreement = proposed?.agreement_valid_from ?? advanced.agreement_valid_from;
        if (agreement && (!earliestAgreement || agreement < earliestAgreement)) {
          earliestAgreement = agreement;
        }
        const baseDate = base.agreement_valid_from ?? base.reference_date;
        if (agreement) {
          const { rows: y } = await tx.execute<{ d: string }>(
            sql`select (${baseDate}::date + interval '1 year')::date::text as d`,
          );
          if (agreement < y[0]!.d) {
            warnings.push(
              `${sheet.category}: anualidade incompleta. A data-base anterior é ${br(baseDate)} e a nova convenção vale desde ${br(agreement)} (art. 135, § 3º).`,
            );
          }
        } else {
          warnings.push(
            `${sheet.category}: informe a vigência da nova convenção ou acordo coletivo na versão proposta.`,
          );
        }
        if (
          [proposed, advanced].some(
            (v) => v && Number(v.supplies_per_position) !== Number(base.supplies_per_position),
          )
        ) {
          warnings.push(
            `${sheet.category}: os insumos variaram. Na repactuação, só a mão de obra segue a convenção; insumos costumam seguir o reajuste por índice (art. 135, § 4º).`,
          );
        }
      }

      const perPosition = diff(advanced.monthly_per_position, base.monthly_per_position);
      const amountFor = async (v: VersionRow | null): Promise<string | null> => {
        if (!v) return null;
        const d = diff(v.monthly_per_position, base.monthly_per_position);
        if (sheet.item_id) {
          const { rows: r } = await tx.execute<{ a: string }>(sql`
            select round(greatest(ci.quantity - contracts.item_executed_before(ci.tenant_id, ci.id,
              ${body.effectsOn}::date), 0) * ${d}::numeric, 2)::text as a
            from contracts.contract_items ci where ci.id = ${sheet.item_id}`);
          return r[0]!.a;
        }
        const { rows: r } = await tx.execute<{ a: string }>(sql`
          select round(${d}::numeric * ${sheet.positions}::numeric * ${remainingMonths}::numeric, 2)::text as a`);
        return r[0]!.a;
      };
      let priceBefore: string | null = null;
      let priceAfter: string | null = null;
      if (sheet.item_id) {
        const { rows: p } = await tx.execute<{ before: string; after: string }>(sql`
          select contracts.item_price_on(ci.tenant_id, ci.id, ${body.effectsOn}::date)::numeric(18, 4)::text as before,
            greatest(contracts.item_price_on(ci.tenant_id, ci.id, ${body.effectsOn}::date)
              + ${perPosition}::numeric, 0)::numeric(18, 4)::text as after
          from contracts.contract_items ci where ci.id = ${sheet.item_id}`);
        priceBefore = p[0]!.before;
        priceAfter = p[0]!.after;
      }
      categories.push({
        sheetId,
        category: sheet.category,
        positions: sheet.positions,
        contractItemId: sheet.item_id,
        base: toVersion(base),
        proposed: proposed ? toVersion(proposed) : null,
        analyzed: analyzed ? toVersion(analyzed) : null,
        approved: approved ? toVersion(approved) : null,
        monthlyPerPositionDifference: perPosition,
        remainingMonths,
        requestedAmount: (await amountFor(proposed ?? advanced))!,
        analyzedAmount: await amountFor(analyzed),
        approvedAmount: await amountFor(approved),
        unitPriceBefore: priceBefore,
        unitPriceAfter: priceAfter,
      });
    }

    const sum = (xs: (string | null)[]) =>
      (xs.reduce((s, x) => s + Math.round(Number(x ?? 0) * 100), 0) / 100).toFixed(2);
    const anyAnalyzed = categories.some((c) => c.analyzedAmount !== null);
    const anyApproved = categories.some((c) => c.approvedAmount !== null);

    const from = ch.track === 'repactuacao' ? earliestAgreement : ch.events_start_on;
    const preclusion = from
      ? await preclusionWarning(tx, ch.contract_id, from, ch.requested_on)
      : null;
    if (preclusion) warnings.push(preclusion);
    if (ch.track === 'repactuacao' && earliestAgreement && body.effectsOn < earliestAgreement) {
      warnings.push(
        `Os efeitos (${br(body.effectsOn)}) começam antes da vigência da nova convenção (${br(earliestAgreement)}).`,
      );
    }
    if (Number(remainingMonths) === 0) {
      warnings.push('Os efeitos começam depois do fim da vigência: não há meses a repactuar.');
    }

    return {
      changeId: ch.id,
      track: ch.track as RepactuationResult['track'],
      effectsOn: body.effectsOn,
      contractEndsOn: ch.contract_ends_on,
      categories,
      requestedAmount: sum(categories.map((c) => c.requestedAmount)),
      analyzedAmount: anyAnalyzed ? sum(categories.map((c) => c.analyzedAmount)) : null,
      approvedAmount: anyApproved ? sum(categories.map((c) => c.approvedAmount)) : null,
      warnings,
    };
  }
}
