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
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes } from '@nestjs/swagger';
import {
  CHANGE_OPEN_STATUSES,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  adjustmentIndexInputSchema,
  adjustmentIndexUpdateSchema,
  indexValueInputSchema,
  priceAdjustmentInputSchema,
  type AdjustmentIndex,
  type ChangeStatus,
  type ChangeTrack,
  type IndexValue,
  type PriceAdjustmentInput,
  type PriceAdjustmentItem,
  type PriceAdjustmentResult,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import {
  RequireModule,
  RequirePermission,
  AllowWhenReadOnly,
} from '../../../common/policy/access-policy.decorators';
import { fieldError, isUniqueViolation } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { br } from '../finance/shared';
import { dbConstraint } from '../inspection/shared';
import { iso } from '../inspection/record-history';
import { CHANGE_CONFIGURE, CHANGE_READ, TRACK_PERMISSION, changeGuard } from './shared';

const ADJUST = TRACK_PERMISSION.reajuste;

interface IndexRow extends Record<string, unknown> {
  id: string;
  code: string;
  name: string;
  source: string;
  source_url: string | null;
  sgs_series: number | null;
  description: string | null;
  is_system: boolean;
  active: boolean;
  value_count: number;
  first_month: string | null;
  last_month: string | null;
}

const INDEX_SELECT = sql`
  select i.id, i.code, i.name, i.source, i.source_url, i.sgs_series, i.description, i.is_system,
    i.active,
    (select count(*)::int from contracts.adjustment_index_current v where v.index_id = i.id)
      as value_count,
    (select min(v.reference_month)::text from contracts.adjustment_index_current v
     where v.index_id = i.id) as first_month,
    (select max(v.reference_month)::text from contracts.adjustment_index_current v
     where v.index_id = i.id) as last_month
  from contracts.adjustment_indices i`;

const toIndex = (r: IndexRow): AdjustmentIndex => ({
  id: r.id,
  code: r.code,
  name: r.name,
  source: r.source,
  sourceUrl: r.source_url,
  sgsSeries: r.sgs_series,
  description: r.description,
  isSystem: r.is_system,
  active: r.active,
  valueCount: r.value_count,
  firstMonth: r.first_month,
  lastMonth: r.last_month,
});

const monthLabel = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
const pctLabel = (p: string) => `${Number(p).toFixed(4).replace('.', ',')}%`;

interface ChangeForAdjustment extends Record<string, unknown> {
  id: string;
  contract_id: string;
  track: ChangeTrack;
  status: ChangeStatus;
  contract_base_date: string | null;
}

/**
 * Índices de reajuste e cálculo do reajuste por índice (fase 07, entrega 4). Nenhum valor de
 * índice é inventado: cada mês entra com a fonte consultada, e mês sem valor impede o cálculo.
 * O reajuste incide sobre o que falta executar na data dos efeitos; medições já valoradas a
 * partir dela geram diferença retroativa (registrada na formalização).
 */
@ApiTags('Alterações contratuais')
@Controller({ version: '1' })
@RequireModule('contracts.amendments')
export class PriceAdjustmentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly files: FilesService,
  ) {}

  @Get('adjustment-indices')
  @RequirePermission(CHANGE_READ)
  indices(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: AdjustmentIndex[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<IndexRow>(sql`
        ${INDEX_SELECT} order by i.active desc, i.name`);
      return { items: rows.map(toIndex) };
    });
  }

  @Post('adjustment-indices')
  @RequirePermission(CHANGE_CONFIGURE)
  createIndex(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(adjustmentIndexInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.adjustment_indices
            (tenant_id, code, name, source, source_url, sgs_series, description, created_by,
             updated_by)
          values (${tenant.tenantId}, ${body.code}, ${body.name}, ${body.source},
            ${body.sourceUrl ?? null}, ${body.sgsSeries ?? null}, ${body.description ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((error: unknown) => {
          if (isUniqueViolation(error)) fieldError('code', 'já existe índice com este código');
          throw error;
        });
      await this.audit.record(tx, tenant, {
        action: 'adjustment_index.created',
        entityType: 'adjustment_index',
        entityId: rows[0]!.id,
        after: body,
      });
      return { id: rows[0]!.id };
    });
  }

  @Patch('adjustment-indices/:id')
  @RequirePermission(CHANGE_CONFIGURE)
  updateIndex(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(adjustmentIndexUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const cols: [keyof typeof body, string][] = [
        ['name', 'name'],
        ['source', 'source'],
        ['sourceUrl', 'source_url'],
        ['sgsSeries', 'sgs_series'],
        ['description', 'description'],
        ['active', 'active'],
      ];
      const sets = cols
        .filter(([k]) => body[k] !== undefined)
        .map(([k, c]) => sql`${sql.raw(c)} = ${body[k] ?? null}`);
      if (sets.length === 0) return { id };
      const { rows } = await tx.execute(sql`
        update contracts.adjustment_indices
        set ${sql.join(sets, sql`, `)}, updated_by = ${tenant.userId}
        where id = ${id} returning id`);
      if (!rows[0]) throw new ProblemException('notFound', 'Índice não encontrado.');
      await this.audit.record(tx, tenant, {
        action: 'adjustment_index.updated',
        entityType: 'adjustment_index',
        entityId: id,
        after: body,
      });
      return { id };
    });
  }

  @Get('adjustment-indices/:id/values')
  @RequirePermission(CHANGE_READ)
  values(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ index: AdjustmentIndex; items: IndexValue[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const index = await this.loadIndex(tx, id);
      const { rows } = await tx.execute<{
        id: string;
        reference_month: string;
        monthly_rate: string | null;
        index_number: string | null;
        origin: IndexValue['origin'];
        source_reference: string;
        file_id: string | null;
        supersedes_id: string | null;
        reason: string | null;
        created_at: Date;
        created_by: string | null;
      }>(sql`
        select v.id, v.reference_month::text, v.monthly_rate::text, v.index_number::text,
          v.origin, v.source_reference, v.file_id, v.supersedes_id, v.reason, v.created_at,
          u.full_name as created_by
        from contracts.adjustment_index_current v
        left join core.users u on u.id = v.created_by
        where v.index_id = ${id}
        order by v.reference_month desc`);
      return {
        index,
        items: rows.map((r) => ({
          id: r.id,
          referenceMonth: r.reference_month,
          monthlyRate: r.monthly_rate,
          indexNumber: r.index_number,
          origin: r.origin,
          sourceReference: r.source_reference,
          fileId: r.file_id,
          supersedesId: r.supersedes_id,
          reason: r.reason,
          createdAt: iso(r.created_at)!,
          createdBy: r.created_by,
        })),
      };
    });
  }

  /**
   * Guarda o arquivo da fonte consultada (PDF ou imagem da publicação do índice) antes do
   * lançamento do valor; devolve o `fileId` para o lançamento.
   */
  @Post('adjustment-indices/files')
  @RequirePermission(CHANGE_READ)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: DOCUMENT_MAX_BYTES + 1, files: 1 } }),
  )
  uploadSource(
    @CurrentTenant() tenant: TenantRequestContext,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ fileId: string; name: string }> {
    if (!file) fieldError('arquivo', 'anexe o arquivo da fonte');
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = await this.access.permissions(tx, tenant);
      if (!perms.has(ADJUST) && !perms.has(CHANGE_CONFIGURE)) {
        throw new ProblemException('permissionDenied', undefined, { permission: ADJUST });
      }
      const stored = await this.files.store(
        tx,
        tenant,
        {
          buffer: file.buffer,
          originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        },
        { allowed: DOCUMENT_MIME_TYPES, maxBytes: DOCUMENT_MAX_BYTES },
      );
      return { fileId: stored.id, name: stored.name };
    });
  }

  /** Baixa o arquivo da fonte de um valor de índice. */
  @Get('adjustment-index-values/:id/file')
  @RequirePermission(CHANGE_READ)
  async sourceFile(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ file_id: string | null }>(sql`
        select file_id from contracts.adjustment_index_values where id = ${id}`);
      if (!rows[0]?.file_id) {
        throw new ProblemException('notFound', 'Este valor não tem arquivo da fonte.');
      }
      return this.files.open(tx, rows[0].file_id);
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

  /** Lança o valor de um mês (ou corrige o vigente, com motivo), sempre com a fonte. */
  @Post('adjustment-indices/:id/values')
  @RequirePermission(CHANGE_READ)
  addValue(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(indexValueInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = await this.access.permissions(tx, tenant);
      if (!perms.has(ADJUST) && !perms.has(CHANGE_CONFIGURE)) {
        throw new ProblemException('permissionDenied', undefined, { permission: ADJUST });
      }
      await this.loadIndex(tx, id);
      if (body.fileId) {
        const { rows } = await tx.execute(sql`
          select 1 from core.files
          where id = ${body.fileId} and deleted_at is null and status <> 'rejected'`);
        if (!rows[0]) fieldError('fileId', 'arquivo não encontrado');
      }
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.adjustment_index_values
            (tenant_id, index_id, reference_month, monthly_rate, index_number, origin,
             source_reference, file_id, supersedes_id, reason, created_by)
          values (${tenant.tenantId}, ${id}, ${body.referenceMonth}, ${body.monthlyRate ?? null},
            ${body.indexNumber ?? null}, 'manual', ${body.sourceReference}, ${body.fileId ?? null},
            ${body.supersedesId ?? null}, ${body.reason ?? null}, ${tenant.userId})
          returning id`,
        )
        .catch((error: unknown) => {
          const c = dbConstraint(error);
          if (c === 'adjustment_index_values_month_key') {
            fieldError(
              'referenceMonth',
              'este mês já tem valor; para mudar, registre a correção do valor vigente',
            );
          }
          if (
            c === 'adjustment_index_values_supersedes' ||
            c === 'adjustment_index_values_supersedes_key'
          ) {
            fieldError(
              'supersedesId',
              'só o valor vigente do mesmo índice e mês pode ser corrigido',
            );
          }
          if (c === 'adjustment_index_values_rate_check') {
            fieldError('monthlyRate', 'variação mensal inválida');
          }
          throw error;
        });
      await this.audit.record(tx, tenant, {
        action: body.supersedesId
          ? 'adjustment_index_value.corrected'
          : 'adjustment_index_value.added',
        entityType: 'adjustment_index',
        entityId: id,
        after: body,
        reason: body.reason ?? undefined,
      });
      return { id: rows[0]!.id };
    });
  }

  @Get('contract-changes/:id/price-adjustment')
  @RequirePermission(CHANGE_READ)
  saved(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ adjustment: PriceAdjustmentResult | null }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.loadChange(tx, tenant, id);
      const { rows } = await tx.execute<{ memory: PriceAdjustmentResult; calculated_at: Date }>(
        sql`select memory, calculated_at from contracts.price_adjustments where change_id = ${id}`,
      );
      if (!rows[0]) return { adjustment: null };
      return {
        adjustment: { ...rows[0].memory, saved: true, calculatedAt: iso(rows[0].calculated_at) },
      };
    });
  }

  /** Simula o cálculo sem gravar. */
  @Post('contract-changes/:id/price-adjustment/simulate')
  @AllowWhenReadOnly()
  @RequirePermission(CHANGE_READ)
  simulate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PriceAdjustmentResult> {
    const body = parseBody(priceAdjustmentInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const ch = await this.loadChange(tx, tenant, id);
      return this.calculate(tx, ch, body);
    });
  }

  /**
   * Grava o cálculo e a memória no pedido de reajuste e troca as alterações do pedido pelas
   * linhas de preço resultantes (uma por item), que a formalização da apostila aplica.
   */
  @Put('contract-changes/:id/price-adjustment')
  @RequirePermission(ADJUST)
  save(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PriceAdjustmentResult> {
    const body = parseBody(priceAdjustmentInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.loadChange(tx, tenant, id);
      await this.access.lockForWrite(tx, tenant, before.contract_id, ADJUST);
      await tx.execute(sql`select 1 from contracts.contract_changes where id = ${id} for update`);
      const ch = await this.loadChange(tx, tenant, id);
      if (!CHANGE_OPEN_STATUSES.includes(ch.status)) {
        throw new ProblemException(
          'invalidState',
          'Depois da decisão, o cálculo do reajuste não muda.',
        );
      }
      const result = await this.calculate(tx, ch, body);
      const memory = { ...result, saved: true, calculatedAt: new Date().toISOString() };
      await changeGuard(
        tx.execute(sql`
          insert into contracts.price_adjustments
            (tenant_id, contract_id, change_id, method, index_id, base_date, period_start_month,
             period_end_month, right_acquired_on, factor, percentage, base_amount,
             adjustment_amount, effects_on, memory, calculated_at, created_by, updated_by)
          values (${tenant.tenantId}, ${ch.contract_id}, ${id}, ${body.method},
            ${body.indexId ?? null}, ${result.baseDate}, ${result.periodStartMonth},
            ${result.periodEndMonth}, ${result.rightAcquiredOn}, ${result.factor},
            ${result.percentage}, ${result.baseAmount}, ${result.adjustmentAmount},
            ${result.effectsOn}, ${JSON.stringify(memory)}::jsonb, now(), ${tenant.userId},
            ${tenant.userId})
          on conflict (change_id) do update set
            method = excluded.method, index_id = excluded.index_id,
            base_date = excluded.base_date, period_start_month = excluded.period_start_month,
            period_end_month = excluded.period_end_month,
            right_acquired_on = excluded.right_acquired_on, factor = excluded.factor,
            percentage = excluded.percentage, base_amount = excluded.base_amount,
            adjustment_amount = excluded.adjustment_amount, effects_on = excluded.effects_on,
            memory = excluded.memory, calculated_at = now(), updated_by = excluded.updated_by`),
      );
      await changeGuard(
        tx.execute(sql`delete from contracts.contract_change_lines where change_id = ${id}`),
      );
      const label = `Reajuste de ${pctLabel(result.percentage)}${
        result.index
          ? ` (${result.index.name}, ${monthLabel(result.periodStartMonth)} a ${monthLabel(result.periodEndMonth)})`
          : ''
      }`;
      let position = 0;
      for (const item of result.items) {
        if (item.priceAfter === item.priceBefore) continue;
        position += 1;
        await changeGuard(
          tx.execute(sql`
            insert into contracts.contract_change_lines
              (tenant_id, contract_id, change_id, position, nature, contract_item_id,
               unit_price_after, effects_on, description, requested_amount, created_by,
               updated_by)
            values (${tenant.tenantId}, ${ch.contract_id}, ${id}, ${position}, 'preco',
              ${item.itemId}, ${item.priceAfter}, ${result.effectsOn}, ${label},
              ${item.amount.replace('-', '')}, ${tenant.userId}, ${tenant.userId})`),
        );
      }
      if (result.items.length === 0 && result.baseAmount && Number(result.adjustmentAmount) !== 0) {
        await changeGuard(
          tx.execute(sql`
            insert into contracts.contract_change_lines
              (tenant_id, contract_id, change_id, position, nature, direction, effects_on,
               description, requested_amount, created_by, updated_by)
            values (${tenant.tenantId}, ${ch.contract_id}, ${id}, 1, 'valor',
              ${Number(result.adjustmentAmount) < 0 ? 'supressao' : 'acrescimo'},
              ${result.effectsOn}, ${label}, ${result.adjustmentAmount.replace('-', '')},
              ${tenant.userId}, ${tenant.userId})`),
        );
      }
      await changeGuard(
        tx.execute(sql`
          update contracts.contract_changes
          set requested_amount = ${result.adjustmentAmount.replace('-', '')},
            effects_start_on = ${result.effectsOn}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_adjustment.calculated',
        entityType: 'contract_change',
        entityId: id,
        after: {
          factor: result.factor,
          percentage: result.percentage,
          adjustmentAmount: result.adjustmentAmount,
        },
      });
      return memory;
    });
  }

  // -----------------------------------------------------------------------------------------

  private async loadIndex(tx: Transaction, id: string): Promise<AdjustmentIndex> {
    const { rows } = await tx.execute<IndexRow>(sql`${INDEX_SELECT} where i.id = ${id}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Índice não encontrado.');
    return toIndex(rows[0]);
  }

  private async loadChange(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ChangeForAdjustment> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<ChangeForAdjustment>(sql`
      select ch.id, ch.contract_id, ch.track, ch.status, c.base_date::text as contract_base_date
      from contracts.contract_changes ch
      join contracts.contracts c on c.tenant_id = ch.tenant_id and c.id = ch.contract_id
      where ch.id = ${id} and c.deleted_at is null and ${v.where}`);
    const ch = rows[0];
    if (!ch) throw new ProblemException('notFound', 'Pedido de alteração não encontrado.');
    if (ch.track !== 'reajuste') {
      throw new ProblemException(
        'invalidState',
        'O cálculo por índice vale para pedidos de reajuste.',
      );
    }
    return ch;
  }

  /** Cálculo do reajuste (sem gravar). Toda a aritmética é feita em `numeric` no banco. */
  private async calculate(
    tx: Transaction,
    ch: ChangeForAdjustment,
    body: PriceAdjustmentInput,
  ): Promise<PriceAdjustmentResult> {
    const warnings: string[] = [];

    // Data-base: a informada, a dos efeitos do último reajuste formalizado ou a do contrato.
    const { rows: last } = await tx.execute<{ effects_on: string | null }>(sql`
      select max(pa.effects_on)::text as effects_on
      from contracts.price_adjustments pa
      join contracts.contract_changes c2 on c2.tenant_id = pa.tenant_id and c2.id = pa.change_id
      where pa.contract_id = ${ch.contract_id} and c2.id <> ${ch.id}
        and c2.status in ('formalizada', 'encerrada')`);
    const baseDate = body.baseDate ?? last[0]?.effects_on ?? ch.contract_base_date ?? null;
    let rightAcquiredOn: string | null = null;
    if (baseDate) {
      const { rows } = await tx.execute<{ d: string }>(
        sql`select (${baseDate}::date + interval '1 year')::date::text as d`,
      );
      rightAcquiredOn = rows[0]!.d;
      if (body.effectsOn < rightAcquiredOn) {
        warnings.push(
          `Anualidade incompleta: a data-base é ${br(baseDate)} e o direito ao reajuste só nasce em ${br(rightAcquiredOn)}.`,
        );
      }
    } else {
      warnings.push(
        'O contrato não tem data-base cadastrada: confira a anualidade (art. 25, § 7º, e art. 92, § 3º).',
      );
    }

    let index: PriceAdjustmentResult['index'] = null;
    let months: PriceAdjustmentResult['months'] = [];
    let factor: string;
    let formula: string;
    if (body.method === 'indice') {
      const idx = await this.loadIndex(tx, body.indexId!);
      if (!idx.active) fieldError('indexId', 'índice inativo');
      index = { id: idx.id, code: idx.code, name: idx.name, source: idx.source };
      const { rows } = await tx.execute<{
        month: string;
        monthly_rate: string | null;
        index_number: string | null;
        source_reference: string | null;
      }>(sql`
        select g::date::text as month, v.monthly_rate::text, v.index_number::text,
          v.source_reference
        from generate_series(${body.periodStartMonth}::date, ${body.periodEndMonth}::date,
          interval '1 month') g
        left join contracts.adjustment_index_current v
          on v.index_id = ${idx.id} and v.reference_month = g::date
        order by g`);
      const missing = rows.filter((r) => r.source_reference === null).map((r) => r.month);
      const allRates = missing.length === 0 && rows.every((r) => r.monthly_rate !== null);
      if (allRates) {
        const { rows: f } = await tx.execute<{ f: string }>(sql`
          with recursive m as (
            select row_number() over (order by v.reference_month) as rn, v.monthly_rate
            from contracts.adjustment_index_current v
            where v.index_id = ${idx.id}
              and v.reference_month between ${body.periodStartMonth}::date and ${body.periodEndMonth}::date
          ), p(rn, f) as (
            select 0::bigint, 1::numeric
            union all
            select m.rn, round(p.f * (1 + m.monthly_rate / 100), 12) from p join m on m.rn = p.rn + 1
          )
          select round(f, 8)::text as f from p order by rn desc limit 1`);
        factor = f[0]!.f;
        formula = 'Fator = produto de (1 + variação mensal ÷ 100) nos meses do período';
      } else {
        // Sem todas as variações, usa a razão dos números-índice: mês final ÷ mês anterior ao inicial.
        const { rows: n } = await tx.execute<{
          before: string | null;
          after: string | null;
          prev: string;
        }>(
          sql`
          select
            (select index_number::text from contracts.adjustment_index_current
             where index_id = ${idx.id}
               and reference_month = (${body.periodStartMonth}::date - interval '1 month')::date)
              as before,
            (select index_number::text from contracts.adjustment_index_current
             where index_id = ${idx.id} and reference_month = ${body.periodEndMonth}::date) as after,
            (${body.periodStartMonth}::date - interval '1 month')::date::text as prev`,
        );
        if (!n[0]!.before || !n[0]!.after) {
          const need = [...missing];
          if (!n[0]!.before && !need.includes(n[0]!.prev)) need.unshift(n[0]!.prev);
          throw new ProblemException(
            'validation',
            `Faltam valores do índice para calcular: ${need.map(monthLabel).join(', ')}. Lance-os com a fonte consultada; nenhum valor é estimado.`,
            {
              errors: [{ field: 'periodStartMonth', message: 'meses sem valor do índice' }],
              missingMonths: need,
            },
          );
        }
        const { rows: f } = await tx.execute<{ f: string }>(
          sql`select round(${n[0]!.after}::numeric / ${n[0]!.before}::numeric, 8)::text as f`,
        );
        factor = f[0]!.f;
        formula = `Fator = número-índice de ${monthLabel(body.periodEndMonth)} ÷ número-índice de ${monthLabel(n[0]!.prev)}`;
      }
      months = rows
        .filter((r) => r.source_reference !== null)
        .map((r) => ({
          month: r.month,
          monthlyRate: r.monthly_rate,
          indexNumber: r.index_number,
          sourceReference: r.source_reference!,
        }));
    } else {
      const { rows: f } = await tx.execute<{ f: string }>(
        sql`select round(1 + ${body.manualPercentage}::numeric / 100, 8)::text as f`,
      );
      factor = f[0]!.f;
      formula = 'Fator = 1 + percentual informado ÷ 100 (método manual, com justificativa)';
    }
    if (Number(factor) <= 0) fieldError('manualPercentage', 'o fator precisa ser positivo');
    const { rows: p } = await tx.execute<{ p: string }>(
      sql`select round((${factor}::numeric - 1) * 100, 6)::text as p`,
    );
    const percentage = p[0]!.p;
    if (Number(percentage) < 0) {
      warnings.push(
        'Variação negativa no período (deflação): os preços diminuem. Confira a cláusula de reajuste do contrato.',
      );
    }

    const { rows: items } = await tx.execute<{
      id: string;
      description: string;
      unit: string;
      quantity: string;
      executed: string;
      remaining: string;
      price_before: string;
      price_after: string;
      amount: string;
      retro: string;
    }>(sql`
      with base as (
        select ci.id, ci.position, ci.description, ci.unit, ci.quantity,
          contracts.item_executed_before(ci.tenant_id, ci.id, ${body.effectsOn}::date) as executed,
          contracts.item_price_on(ci.tenant_id, ci.id, ${body.effectsOn}::date) as price_before
        from contracts.contract_items ci
        where ci.contract_id = ${ch.contract_id}
      ), calc as (
        select b.*, round(b.price_before * ${factor}::numeric, 4) as price_after,
          greatest(b.quantity - b.executed, 0) as remaining
        from base b
      )
      select c.id, c.description, c.unit, c.quantity::text, c.executed::numeric(18, 4)::text as executed,
        c.remaining::numeric(18, 4)::text as remaining, c.price_before::numeric(18, 4)::text as price_before,
        c.price_after::numeric(18, 4)::text as price_after,
        round(c.remaining * (c.price_after - c.price_before), 2)::text as amount,
        coalesce((
          select round(sum(v.accepted_quantity * (c.price_after - v.unit_price)), 2)
          from contracts.measurement_valuations v
          join contracts.contract_measurements m on m.tenant_id = v.tenant_id and m.id = v.measurement_id
          where v.contract_item_id = c.id and m.period_end >= ${body.effectsOn}::date
        ), 0)::text as retro
      from calc c
      order by c.position`);
    const itemRows: PriceAdjustmentItem[] = items.map((i) => ({
      itemId: i.id,
      description: i.description,
      unit: i.unit,
      quantity: i.quantity,
      executedBefore: i.executed,
      remaining: i.remaining,
      priceBefore: i.price_before,
      priceAfter: i.price_after,
      amount: i.amount,
    }));
    let baseAmount: string | null = null;
    let adjustmentAmount: string;
    if (itemRows.length > 0) {
      const { rows: s } = await tx.execute<{ total: string; retro: string }>(sql`
        select coalesce(sum(a), 0)::numeric(18, 2)::text as total,
          coalesce(sum(r), 0)::numeric(18, 2)::text as retro
        from unnest(${`{${items.map((i) => i.amount).join(',')}}`}::numeric[],
          ${`{${items.map((i) => i.retro).join(',')}}`}::numeric[]) as x(a, r)`);
      adjustmentAmount = s[0]!.total;
      const retro = s[0]!.retro;
      if (body.baseAmount) {
        warnings.push('O contrato tem itens: o valor-base informado foi ignorado.');
      }
      return this.result(body, {
        index,
        baseDate,
        rightAcquiredOn,
        months,
        formula,
        factor,
        percentage,
        items: itemRows,
        baseAmount,
        adjustmentAmount,
        retroactiveEstimate: retro,
        warnings,
      });
    }
    if (!body.baseAmount) {
      fieldError(
        'baseAmount',
        'o contrato não tem itens: informe o valor sobre o qual o reajuste incide',
      );
    }
    if (!body.justification) {
      fieldError('justification', 'justifique o valor-base de contrato sem itens');
    }
    baseAmount = body.baseAmount;
    const { rows: a } = await tx.execute<{ a: string }>(
      sql`select round(${baseAmount}::numeric * (${factor}::numeric - 1), 2)::text as a`,
    );
    adjustmentAmount = a[0]!.a;
    return this.result(body, {
      index,
      baseDate,
      rightAcquiredOn,
      months,
      formula,
      factor,
      percentage,
      items: [],
      baseAmount,
      adjustmentAmount,
      retroactiveEstimate: '0.00',
      warnings,
    });
  }

  private result(
    body: PriceAdjustmentInput,
    r: Omit<
      PriceAdjustmentResult,
      | 'method'
      | 'periodStartMonth'
      | 'periodEndMonth'
      | 'effectsOn'
      | 'justification'
      | 'saved'
      | 'calculatedAt'
    >,
  ): PriceAdjustmentResult {
    return {
      method: body.method,
      periodStartMonth: body.periodStartMonth,
      periodEndMonth: body.periodEndMonth,
      effectsOn: body.effectsOn,
      justification: body.justification ?? null,
      saved: false,
      calculatedAt: null,
      ...r,
    };
  }
}
