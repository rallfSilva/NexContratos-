import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  CLASSIFICATION_TYPES,
  type ClassificationEntry,
  type ClassificationType,
  type ContractClassifications,
  classificationInputSchema,
  classificationUpdateSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import {
  AnyMember,
  RequireModule,
  RequirePermission,
} from '../../common/policy/access-policy.decorators';
import { mapConstraint } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody } from '../../common/validation/zod';
import { AuditService } from '../../core/audit/audit.service';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';

const TABLES: Record<ClassificationType, { table: string; entity: string; unique: string }> = {
  categorias: {
    table: 'contracts.contract_categories',
    entity: 'contract_category',
    unique: 'contract_categories_tenant_code_key',
  },
  caracteristicas: {
    table: 'contracts.contract_characteristics',
    entity: 'contract_characteristic',
    unique: 'contract_characteristics_tenant_code_key',
  },
};

interface Row extends Record<string, unknown> {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_system: boolean;
  active: boolean;
}

const toEntry = (r: Row): ClassificationEntry => ({
  id: r.id,
  code: r.code,
  name: r.name,
  description: r.description,
  isSystem: r.is_system,
  active: r.active,
});

function tableOf(type: string) {
  if (!(type in CLASSIFICATION_TYPES)) {
    throw new ProblemException('notFound', 'Catálogo não encontrado.');
  }
  return TABLES[type as ClassificationType];
}

/**
 * Catálogos configuráveis de categorias e características contratuais. Nenhuma regra de negócio
 * depende do código: o órgão cria, renomeia e inativa conforme a sua realidade.
 */
@ApiTags('Contratos')
@Controller({ path: 'contract-classifications', version: '1' })
@RequireModule('contracts.core')
export class ContractClassificationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @AnyMember()
  list(@CurrentTenant() tenant: TenantRequestContext): Promise<ContractClassifications> {
    return this.tenantDb.run(tenant, async (tx) => ({
      categories: await this.rows(tx, TABLES.categorias.table),
      characteristics: await this.rows(tx, TABLES.caracteristicas.table),
    }));
  }

  @Post(':type')
  @RequirePermission('contracts:classification:manage')
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('type') type: string,
    @Body() raw: unknown,
  ) {
    const t = tableOf(type);
    const body = parseBody(classificationInputSchema, raw);
    return this.tenantDb
      .run(tenant, async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into ${sql.raw(t.table)} (tenant_id, code, name, description, created_by, updated_by)
          values (${tenant.tenantId}, ${body.code}, ${body.name}, ${body.description ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id`);
        const id = rows[0]!.id;
        await this.audit.record(tx, tenant, {
          action: `${t.entity}.created`,
          entityType: t.entity,
          entityId: id,
          after: body,
        });
        return { id };
      })
      .catch((e: unknown) =>
        mapConstraint(e, {
          [t.unique]: { message: 'Já existe um item com este código.', conflict: true },
        }),
      );
  }

  @Patch(':type/:id')
  @RequirePermission('contracts:classification:manage')
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('type') type: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const t = tableOf(type);
    const body = parseBody(classificationUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<Row>(
        sql`select * from ${sql.raw(t.table)} where id = ${id} for update`,
      );
      const before = rows[0];
      if (!before) throw new ProblemException('notFound', 'Item não encontrado.');
      await tx.execute(sql`
        update ${sql.raw(t.table)} set
          name = coalesce(${body.name ?? null}, name),
          description = ${body.description === undefined ? before.description : body.description},
          active = coalesce(${body.active ?? null}::boolean, active),
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: `${t.entity}.updated`,
        entityType: t.entity,
        entityId: id,
        before: { name: before.name, description: before.description, active: before.active },
        after: body,
      });
      return { id };
    });
  }

  private async rows(tx: Transaction, table: string): Promise<ClassificationEntry[]> {
    const { rows } = await tx.execute<Row>(sql`
      select id, code, name, description, is_system, active
      from ${sql.raw(table)} order by active desc, name`);
    return rows.map(toEntry);
  }
}
