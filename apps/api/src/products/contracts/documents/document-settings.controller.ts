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
import { ApiTags } from '@nestjs/swagger';
import {
  type DocumentCategory,
  type DocumentKindCategory,
  type Holiday,
  documentCategoryInputSchema,
  documentCategoryUpdateSchema,
  documentKindCategorySchema,
  holidayInputSchema,
  holidayListQuerySchema,
  holidayUpdateSchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { ZodBody } from '../../../common/openapi/openapi';
import {
  AnyMember,
  RequireModule,
  RequirePermission,
} from '../../../common/policy/access-policy.decorators';
import { fieldError, mapConstraint } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { DOCUMENT_READ, DOCUMENT_RETENTION } from './document-access.service';

const HOLIDAY_MANAGE = 'core:holiday:manage';

interface CategoryRow extends Record<string, unknown> {
  id: string;
  code: string;
  name: string;
  description: string | null;
  classification_code: string | null;
  current_retention_years: number | null;
  intermediate_retention_years: number | null;
  final_destination: DocumentCategory['finalDestination'];
  retention_basis: string | null;
  expiry_alert_days: number | null;
  is_system: boolean;
  active: boolean;
  documents: number;
}

const toCategory = (r: CategoryRow): DocumentCategory => ({
  id: r.id,
  code: r.code,
  name: r.name,
  description: r.description,
  classificationCode: r.classification_code,
  currentRetentionYears: r.current_retention_years,
  intermediateRetentionYears: r.intermediate_retention_years,
  finalDestination: r.final_destination,
  retentionBasis: r.retention_basis,
  expiryAlertDays: r.expiry_alert_days,
  isSystem: r.is_system,
  active: r.active,
  documents: r.documents,
});

/** Feriados nacionais fixos (mesma regra de core.is_national_holiday). */
const NATIONAL: [string, string][] = [
  ['01-01', 'Confraternização Universal'],
  ['04-21', 'Tiradentes'],
  ['05-01', 'Dia do Trabalho'],
  ['09-07', 'Independência do Brasil'],
  ['10-12', 'Nossa Senhora Aparecida'],
  ['11-02', 'Finados'],
  ['11-15', 'Proclamação da República'],
  ['11-20', 'Dia Nacional de Zumbi e da Consciência Negra'],
  ['12-25', 'Natal'],
];

/**
 * Configurações da gestão documental (categorias, temporalidade, correspondência de tipos) e o
 * calendário institucional. O calendário é do órgão inteiro: qualquer membro consulta; só
 * `core:holiday:manage` altera.
 */
@ApiTags('Gestão documental')
@Controller({ version: '1' })
export class DocumentSettingsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  @Get('document-categories')
  @RequireModule('contracts.documents')
  @RequirePermission(DOCUMENT_READ)
  categories(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: DocumentCategory[] }> {
    return this.tenantDb.run(tenant, async (tx) => ({
      items: (await this.loadCategories(tx)).map(toCategory),
    }));
  }

  @Post('document-categories')
  @RequireModule('contracts.documents')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(documentCategoryInputSchema)
  createCategory(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<DocumentCategory> {
    const body = parseBody(documentCategoryInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.document_categories (tenant_id, code, name, description,
            classification_code, current_retention_years, intermediate_retention_years,
            final_destination, retention_basis, expiry_alert_days, created_by, updated_by)
          values (${tenant.tenantId}, ${body.code}, ${body.name}, ${body.description ?? null},
            ${body.classificationCode ?? null}, ${body.currentRetentionYears ?? null},
            ${body.intermediateRetentionYears ?? null}, ${body.finalDestination ?? null},
            ${body.retentionBasis ?? null}, ${body.expiryAlertDays ?? null}, ${tenant.userId},
            ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) =>
          mapConstraint(e, {
            document_categories_tenant_code_key: {
              field: 'code',
              message: 'já existe uma categoria com este código',
            },
          }),
        );
      await this.audit.record(tx, tenant, {
        action: 'document_category.created',
        entityType: 'document_category',
        entityId: rows[0]!.id,
        after: body,
      });
      return toCategory((await this.loadCategories(tx, rows[0]!.id))[0]!);
    });
  }

  /** Edita categoria e temporalidade (padrão do sistema também: o órgão ajusta à sua tabela). */
  @Patch('document-categories/:id')
  @RequireModule('contracts.documents')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(documentCategoryUpdateSchema)
  updateCategory(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<DocumentCategory> {
    const body = parseBody(documentCategoryUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = (await this.loadCategories(tx, id))[0];
      if (!before) throw new ProblemException('notFound', 'Categoria não encontrada.');
      const retentionChanged =
        body.currentRetentionYears !== undefined ||
        body.intermediateRetentionYears !== undefined ||
        body.finalDestination !== undefined;
      if (retentionChanged && !body.reason) {
        fieldError('reason', 'informe o motivo (por exemplo, o ato que aprovou a tabela)');
      }
      const sets: SQL[] = [sql`updated_by = ${tenant.userId}`];
      const map: [keyof typeof body, string][] = [
        ['name', 'name'],
        ['description', 'description'],
        ['classificationCode', 'classification_code'],
        ['currentRetentionYears', 'current_retention_years'],
        ['intermediateRetentionYears', 'intermediate_retention_years'],
        ['finalDestination', 'final_destination'],
        ['retentionBasis', 'retention_basis'],
        ['expiryAlertDays', 'expiry_alert_days'],
        ['active', 'active'],
      ];
      for (const [key, column] of map) {
        if (body[key] !== undefined) sets.push(sql`${sql.identifier(column)} = ${body[key]}`);
      }
      await tx.execute(sql`
        update contracts.document_categories set ${sql.join(sets, sql`, `)} where id = ${id}`);
      const after = (await this.loadCategories(tx, id))[0]!;
      await this.audit.record(tx, tenant, {
        action: 'document_category.updated',
        entityType: 'document_category',
        entityId: id,
        before: toCategory(before),
        after: toCategory(after),
        reason: body.reason ?? undefined,
      });
      return toCategory(after);
    });
  }

  @Get('document-kind-categories')
  @RequireModule('contracts.documents')
  @RequirePermission(DOCUMENT_READ)
  kindCategories(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: DocumentKindCategory[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        source: DocumentKindCategory['source'];
        kind: string;
        category_id: string;
      }>(sql`
        select source, kind, category_id from contracts.document_kind_categories
        order by source, kind`);
      return {
        items: rows.map((r) => ({ source: r.source, kind: r.kind, categoryId: r.category_id })),
      };
    });
  }

  /**
   * Muda a categoria padrão de um tipo. Vale para documentos novos; os já indexados mantêm a
   * categoria (podem ser reclassificados um a um).
   */
  @Put('document-kind-categories')
  @RequireModule('contracts.documents')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(documentKindCategorySchema)
  setKindCategory(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<DocumentKindCategory> {
    const body = parseBody(documentKindCategorySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: cat } = await tx.execute(sql`
        select 1 from contracts.document_categories where id = ${body.categoryId} and active`);
      if (!cat[0]) fieldError('categoryId', 'categoria não encontrada ou inativa');
      const { rows: before } = await tx.execute<{ category_id: string }>(sql`
        select category_id from contracts.document_kind_categories
        where source = ${body.source} and kind = ${body.kind}`);
      if (!before[0]) fieldError('kind', 'tipo de documento desconhecido para esta origem');
      await tx.execute(sql`
        update contracts.document_kind_categories
        set category_id = ${body.categoryId}, updated_by = ${tenant.userId}
        where source = ${body.source} and kind = ${body.kind}`);
      await this.audit.record(tx, tenant, {
        action: 'document_kind_category.updated',
        entityType: 'document_kind_category',
        entityId: undefined,
        before: { ...body, categoryId: before[0].category_id },
        after: body,
      });
      return body;
    });
  }

  /** Feriados do ano: nacionais fixos (calculados) e os cadastrados pelo órgão. */
  @Get('holidays')
  @AnyMember()
  holidays(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ year: number; national: { day: string; name: string }[]; items: Holiday[] }> {
    const q = parseQuery(holidayListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const year = q.year ?? Number((await this.today(tx)).slice(0, 4));
      const { rows } = await tx.execute<{
        id: string;
        day: string;
        name: string;
        scope: Holiday['scope'];
        organization_id: string | null;
        organization_name: string | null;
        legal_basis: string | null;
        active: boolean;
      }>(sql`
        select h.id, h.day::text as day, h.name, h.scope, h.organization_id,
          o.name as organization_name, h.legal_basis, h.active
        from core.holidays h
        left join core.organizations o on o.id = h.organization_id
        where extract(year from h.day) = ${year}
        order by h.day, h.name`);
      return {
        year,
        national: NATIONAL.filter(([md]) => md !== '11-20' || year >= 2024).map(([md, name]) => ({
          day: `${year}-${md}`,
          name,
        })),
        items: rows.map((r) => ({
          id: r.id,
          day: r.day,
          name: r.name,
          scope: r.scope,
          organization: r.organization_id
            ? { id: r.organization_id, name: r.organization_name ?? '' }
            : null,
          legalBasis: r.legal_basis,
          active: r.active,
        })),
      };
    });
  }

  @Post('holidays')
  @RequirePermission(HOLIDAY_MANAGE)
  @ZodBody(holidayInputSchema)
  createHoliday(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(holidayInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into core.holidays (tenant_id, organization_id, day, name, scope, legal_basis,
            created_by, updated_by)
          values (${tenant.tenantId}, ${body.organizationId ?? null}, ${body.day}, ${body.name},
            ${body.scope}, ${body.legalBasis ?? null}, ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) =>
          mapConstraint(e, {
            holidays_organization_fk: {
              field: 'organizationId',
              message: 'entidade não encontrada',
            },
          }),
        );
      await this.audit.record(tx, tenant, {
        action: 'holiday.created',
        entityType: 'holiday',
        entityId: rows[0]!.id,
        after: body,
      });
      return { id: rows[0]!.id };
    });
  }

  @Patch('holidays/:id')
  @RequirePermission(HOLIDAY_MANAGE)
  @ZodBody(holidayUpdateSchema)
  updateHoliday(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(holidayUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: before } = await tx.execute(sql`
        select day::text as day, name, scope, organization_id, legal_basis, active
        from core.holidays where id = ${id}`);
      if (!before[0]) throw new ProblemException('notFound', 'Feriado não encontrado.');
      const sets: SQL[] = [sql`updated_by = ${tenant.userId}`];
      const map: [keyof typeof body, string][] = [
        ['day', 'day'],
        ['name', 'name'],
        ['scope', 'scope'],
        ['organizationId', 'organization_id'],
        ['legalBasis', 'legal_basis'],
        ['active', 'active'],
      ];
      for (const [key, column] of map) {
        if (body[key] !== undefined) sets.push(sql`${sql.identifier(column)} = ${body[key]}`);
      }
      await tx.execute(sql`update core.holidays set ${sql.join(sets, sql`, `)} where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'holiday.updated',
        entityType: 'holiday',
        entityId: id,
        before: before[0],
        after: body,
      });
      return { id };
    });
  }

  private async today(tx: Transaction): Promise<string> {
    const { rows } = await tx.execute<{ today: string }>(
      sql`select (now() at time zone 'America/Sao_Paulo')::date::text as today`,
    );
    return rows[0]!.today;
  }

  private async loadCategories(tx: Transaction, id?: string): Promise<CategoryRow[]> {
    const { rows } = await tx.execute<CategoryRow>(sql`
      select c.id, c.code, c.name, c.description, c.classification_code,
        c.current_retention_years, c.intermediate_retention_years, c.final_destination,
        c.retention_basis, c.expiry_alert_days, c.is_system, c.active,
        (select count(*)::int from contracts.document_index i
         where i.category_id = c.id and i.is_current) as documents
      from contracts.document_categories c
      ${id ? sql`where c.id = ${id}` : sql``}
      order by c.active desc, c.name`);
    return rows;
  }
}
