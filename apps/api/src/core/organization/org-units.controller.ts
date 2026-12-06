import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  type OrgUnit,
  reasonBodySchema,
  unitInputSchema,
  unitListQuerySchema,
  unitUpdateSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { ZodBody } from '../../common/openapi/openapi';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { fieldError, mapConstraint } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

interface UnitRow extends Record<string, unknown> {
  id: string;
  organization_id: string;
  organization: string;
  parent_id: string | null;
  kind: string;
  name: string;
  acronym: string | null;
  is_managing_unit: boolean;
  uasg_code: string | null;
  siafi_code: string | null;
  pncp_unit_code: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  member_count: number;
}

const COLUMNS = sql`
  u.id, u.organization_id, o.name as organization, u.parent_id, u.kind, u.name, u.acronym,
  u.is_managing_unit, u.uasg_code, u.siafi_code, u.pncp_unit_code, u.phone, u.email, u.status,
  (select count(*)::int from core.memberships m
   where m.tenant_id = u.tenant_id and m.organizational_unit_id = u.id
     and m.status in ('invited', 'active')) as member_count`;

const toUnit = (r: UnitRow): OrgUnit => ({
  id: r.id,
  organizationId: r.organization_id,
  organization: r.organization,
  parentId: r.parent_id,
  kind: r.kind,
  name: r.name,
  acronym: r.acronym,
  isManagingUnit: r.is_managing_unit,
  uasgCode: r.uasg_code,
  siafiCode: r.siafi_code,
  pncpUnitCode: r.pncp_unit_code,
  phone: r.phone,
  email: r.email,
  status: r.status,
  memberCount: r.member_count,
});

const CONSTRAINTS = {
  organizational_units_no_cycle: {
    field: 'parentId',
    message: 'a unidade superior escolhida é subordinada a esta unidade',
  },
  organizational_units_parent_same_org: {
    field: 'parentId',
    message: 'a unidade superior precisa ser da mesma entidade',
  },
  organizational_units_not_self_parent: {
    field: 'parentId',
    message: 'a unidade não pode ser superior a si mesma',
  },
  organizational_units_parent_fk: { field: 'parentId', message: 'unidade superior inválida' },
  organizational_units_organization_fk: { field: 'organizationId', message: 'entidade inválida' },
};

const FIELD_COLUMNS: Record<string, string> = {
  parentId: 'parent_id',
  kind: 'kind',
  name: 'name',
  acronym: 'acronym',
  isManagingUnit: 'is_managing_unit',
  uasgCode: 'uasg_code',
  siafiCode: 'siafi_code',
  pncpUnitCode: 'pncp_unit_code',
  phone: 'phone',
  email: 'email',
};

/**
 * Estrutura organizacional: secretarias, departamentos, coordenadorias, divisões, setores e
 * unidades administrativas, em hierarquia dentro de cada entidade (CNPJ). O banco barra ciclos e
 * unidade superior de outra entidade; aqui ficam as regras de escopo e de arquivamento.
 */
@ApiTags('Estrutura organizacional')
@Controller({ path: 'org-units', version: '1' })
export class OrgUnitsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @RequirePermission('core:org_unit:read')
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const q = parseQuery(unitListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<UnitRow>(sql`
        select ${COLUMNS}
        from core.organizational_units u
        join core.organizations o on o.tenant_id = u.tenant_id and o.id = u.organization_id
        where u.deleted_at is null
          and (${q.organizationId ?? null}::uuid is null or u.organization_id = ${q.organizationId ?? null})
          and (${q.status ?? null}::text is null or u.status = ${q.status ?? null})
        order by o.is_primary desc, o.name, u.name`);
      return { items: rows.map(toUnit) };
    });
  }

  @Get(':id')
  @RequirePermission('core:org_unit:read')
  get(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => toUnit(await this.load(tx, id)));
  }

  @Post()
  @RequirePermission('core:org_unit:create')
  @ZodBody(unitInputSchema)
  create(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(unitInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.assertInScope(tx, tenant.membershipId, 'core:org_unit:create', {
        organizationId: body.organizationId,
        unitId: body.parentId ?? null,
      });
      await this.assertActiveParent(tx, body.parentId ?? null);
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into core.organizational_units (
            tenant_id, organization_id, parent_id, kind, name, acronym, is_managing_unit,
            uasg_code, siafi_code, pncp_unit_code, phone, email, created_by, updated_by)
          values (${tenant.tenantId}, ${body.organizationId}, ${body.parentId ?? null}, ${body.kind},
            ${body.name}, ${body.acronym ?? null}, ${body.isManagingUnit}, ${body.uasgCode ?? null},
            ${body.siafiCode ?? null}, ${body.pncpUnitCode ?? null}, ${body.phone ?? null}, ${body.email ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) => mapConstraint(e, CONSTRAINTS));
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'org_unit.created',
        entityType: 'org_unit',
        entityId: id,
        after: body,
      });
      return { id };
    });
  }

  @Patch(':id')
  @RequirePermission('core:org_unit:update')
  @ZodBody(unitUpdateSchema)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(unitUpdateSchema, raw);
    if (body.parentId === id) fieldError('parentId', 'a unidade não pode ser superior a si mesma');
    return this.tenantDb.run(tenant, async (tx) => {
      const before = toUnit(await this.load(tx, id, true));
      await this.access.assertInScope(tx, tenant.membershipId, 'core:org_unit:update', {
        organizationId: before.organizationId,
        unitId: id,
      });
      if (before.status !== 'active') {
        throw new ProblemException('invalidState', 'Reative a unidade antes de editá-la.');
      }
      if (body.parentId !== undefined && body.parentId !== before.parentId) {
        await this.assertActiveParent(tx, body.parentId);
      }
      const changes = Object.entries(body).filter(
        ([k, v]) => v !== undefined && FIELD_COLUMNS[k] && before[k as keyof OrgUnit] !== v,
      );
      if (changes.length === 0) return { id };
      const sets = sql.join(
        changes.map(
          ([k, v]) => sql`${sql.identifier(FIELD_COLUMNS[k]!)} = ${v as string | boolean | null}`,
        ),
        sql`, `,
      );
      await tx
        .execute(
          sql`update core.organizational_units set ${sets}, updated_by = ${tenant.userId}
                     where id = ${id}`,
        )
        .catch((e: unknown) => mapConstraint(e, CONSTRAINTS));
      await this.audit.record(tx, tenant, {
        action: 'org_unit.updated',
        entityType: 'org_unit',
        entityId: id,
        before: Object.fromEntries(changes.map(([k]) => [k, before[k as keyof OrgUnit]])),
        after: Object.fromEntries(changes),
      });
      return { id };
    });
  }

  /** Arquiva a unidade. Não arquiva com subunidades ativas nem com servidores lotados. */
  @Post(':id/archive')
  @RequirePermission('core:org_unit:archive')
  @ZodBody(reasonBodySchema)
  archive(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const unit = toUnit(await this.load(tx, id, true));
      await this.access.assertInScope(tx, tenant.membershipId, 'core:org_unit:archive', {
        organizationId: unit.organizationId,
        unitId: id,
      });
      if (unit.status === 'archived') {
        throw new ProblemException('invalidState', 'A unidade já está arquivada.');
      }
      const { rows } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from core.organizational_units
        where parent_id = ${id} and status = 'active' and deleted_at is null`);
      if (rows[0]!.n > 0) {
        throw new ProblemException(
          'invalidState',
          'Arquive ou mova antes as subunidades ativas desta unidade.',
        );
      }
      if (unit.memberCount > 0) {
        throw new ProblemException(
          'invalidState',
          'Há servidores lotados nesta unidade. Altere a lotação deles antes de arquivar.',
        );
      }
      await this.setStatus(tx, tenant, id, 'archived');
      await this.audit.record(tx, tenant, {
        action: 'org_unit.archived',
        entityType: 'org_unit',
        entityId: id,
        before: { status: 'active' },
        after: { status: 'archived' },
        reason,
      });
      return { id };
    });
  }

  @Post(':id/restore')
  @RequirePermission('core:org_unit:archive')
  @ZodBody(reasonBodySchema)
  restore(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const unit = toUnit(await this.load(tx, id, true));
      await this.access.assertInScope(tx, tenant.membershipId, 'core:org_unit:archive', {
        organizationId: unit.organizationId,
        unitId: id,
      });
      if (unit.status === 'active') {
        throw new ProblemException('invalidState', 'A unidade já está ativa.');
      }
      await this.assertActiveParent(tx, unit.parentId, 'Reative antes a unidade superior.');
      await this.setStatus(tx, tenant, id, 'active');
      await this.audit.record(tx, tenant, {
        action: 'org_unit.restored',
        entityType: 'org_unit',
        entityId: id,
        before: { status: 'archived' },
        after: { status: 'active' },
        reason,
      });
      return { id };
    });
  }

  private async setStatus(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    status: 'active' | 'archived',
  ) {
    await tx.execute(sql`update core.organizational_units
      set status = ${status}, updated_by = ${tenant.userId} where id = ${id}`);
  }

  private async assertActiveParent(tx: Transaction, parentId: string | null, message?: string) {
    if (!parentId) return;
    const { rows } = await tx.execute<{ status: string }>(sql`
      select status from core.organizational_units where id = ${parentId} and deleted_at is null`);
    if (!rows[0]) fieldError('parentId', 'unidade superior não encontrada');
    if (rows[0].status !== 'active') {
      if (message) throw new ProblemException('invalidState', message);
      fieldError('parentId', 'a unidade superior está arquivada');
    }
  }

  private async load(tx: Transaction, id: string, forUpdate = false): Promise<UnitRow> {
    const { rows } = await tx.execute<UnitRow>(sql`
      select ${COLUMNS}
      from core.organizational_units u
      join core.organizations o on o.tenant_id = u.tenant_id and o.id = u.organization_id
      where u.id = ${id} and u.deleted_at is null
      ${forUpdate ? sql`for update of u` : sql``}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Unidade não encontrada.');
    return rows[0];
  }
}
