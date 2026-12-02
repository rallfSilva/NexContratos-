import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  type Organization,
  organizationInputSchema,
  organizationStatusSchema,
  organizationUpdateSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { isValidCnpj } from '@nexmind/shared';
import { ZodBody } from '../../common/openapi/openapi';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { fieldError, mapConstraint } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody } from '../../common/validation/zod';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

interface OrgRow extends Record<string, unknown> {
  id: string;
  name: string;
  legal_name: string;
  cnpj: string;
  kind: string;
  power: string | null;
  sphere: string;
  parent_organization_id: string | null;
  pncp_unit_code: string | null;
  street: string | null;
  street_number: string | null;
  complement: string | null;
  district: string | null;
  postal_code: string | null;
  city: string | null;
  ibge_code: string | null;
  uf: string | null;
  phone: string | null;
  email: string | null;
  legal_representative: string | null;
  legal_representative_title: string | null;
  status: string;
  is_primary: boolean;
  unit_count: number;
  updated_at: Date;
  units: {
    id: string;
    name: string;
    acronym: string | null;
    kind: string;
    parentId: string | null;
    isManagingUnit: boolean;
  }[];
}

const COLUMNS = sql`
  o.id, o.name, o.legal_name, o.cnpj, o.kind, o.power, t.sphere, o.parent_organization_id,
  o.pncp_unit_code, o.street, o.street_number, o.complement, o.district, o.postal_code, o.city,
  o.ibge_code, o.uf, o.phone, o.email, o.legal_representative, o.legal_representative_title,
  o.status, o.is_primary, o.updated_at,
  (select count(*)::int from core.organizational_units u
   where u.tenant_id = o.tenant_id and u.organization_id = o.id
     and u.deleted_at is null and u.status = 'active') as unit_count,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', u.id, 'name', u.name, 'acronym', u.acronym, 'kind', u.kind,
             'parentId', u.parent_id, 'isManagingUnit', u.is_managing_unit)
           order by u.name)
    from core.organizational_units u
    where u.tenant_id = o.tenant_id and u.organization_id = o.id
      and u.deleted_at is null and u.status = 'active'
  ), '[]'::jsonb) as units`;

const toOrganization = (r: OrgRow): Organization & { units: OrgRow['units'] } => ({
  id: r.id,
  name: r.name,
  legalName: r.legal_name,
  cnpj: r.cnpj,
  kind: r.kind,
  power: r.power,
  sphere: r.sphere,
  parentOrganizationId: r.parent_organization_id,
  pncpUnitCode: r.pncp_unit_code,
  street: r.street,
  streetNumber: r.street_number,
  complement: r.complement,
  district: r.district,
  postalCode: r.postal_code,
  city: r.city,
  ibgeCode: r.ibge_code,
  uf: r.uf,
  phone: r.phone,
  email: r.email,
  legalRepresentative: r.legal_representative,
  legalRepresentativeTitle: r.legal_representative_title,
  status: r.status,
  isPrimary: r.is_primary,
  unitCount: r.unit_count,
  updatedAt: new Date(r.updated_at).toISOString(),
  units: r.units,
});

const CONSTRAINTS = {
  organizations_tenant_cnpj_key: {
    message: 'Já existe uma entidade com este CNPJ no órgão.',
    conflict: true,
  },
  organizations_parent_fk: { field: 'parentOrganizationId', message: 'entidade superior inválida' },
};

/** Campos editáveis → colunas. */
const FIELD_COLUMNS: Record<string, string> = {
  name: 'name',
  legalName: 'legal_name',
  kind: 'kind',
  power: 'power',
  parentOrganizationId: 'parent_organization_id',
  pncpUnitCode: 'pncp_unit_code',
  street: 'street',
  streetNumber: 'street_number',
  complement: 'complement',
  district: 'district',
  postalCode: 'postal_code',
  city: 'city',
  ibgeCode: 'ibge_code',
  uf: 'uf',
  phone: 'phone',
  email: 'email',
  legalRepresentative: 'legal_representative',
  legalRepresentativeTitle: 'legal_representative_title',
};

/**
 * Entidades contratantes (cada CNPJ do órgão) com suas unidades ativas. A hierarquia entre
 * unidades vem em `parentId`; o frontend monta a árvore.
 */
@ApiTags('Instituições')
@Controller({ path: 'organizations', version: '1' })
export class OrganizationController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @RequirePermission('core:org_unit:read')
  list(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<OrgRow>(sql`
        select ${COLUMNS}
        from core.organizations o join core.tenants t on t.id = o.tenant_id
        where o.deleted_at is null
        order by o.is_primary desc, o.status, o.name`);
      return { items: rows.map(toOrganization) };
    });
  }

  @Get(':id')
  @RequirePermission('core:org_unit:read')
  get(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => toOrganization(await this.load(tx, id)));
  }

  @Post()
  @RequirePermission('core:organization:manage')
  @ZodBody(organizationInputSchema)
  create(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(organizationInputSchema, raw);
    if (!isValidCnpj(body.cnpj)) fieldError('cnpj', 'CNPJ inválido');
    return this.tenantDb.run(tenant, async (tx) => {
      // Nova entidade só por quem administra o órgão inteiro.
      await this.access.assertInScope(tx, tenant.membershipId, 'core:organization:manage', {
        organizationId: null,
      });
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into core.organizations (
            tenant_id, name, legal_name, cnpj, kind, power, parent_organization_id, pncp_unit_code,
            street, street_number, complement, district, postal_code, city, ibge_code, uf,
            phone, email, legal_representative, legal_representative_title, created_by, updated_by)
          values (${tenant.tenantId}, ${body.name}, ${body.legalName}, ${body.cnpj}, ${body.kind},
            ${body.power ?? null}, ${body.parentOrganizationId ?? null}, ${body.pncpUnitCode ?? null},
            ${body.street ?? null}, ${body.streetNumber ?? null}, ${body.complement ?? null},
            ${body.district ?? null}, ${body.postalCode ?? null}, ${body.city ?? null},
            ${body.ibgeCode ?? null}, ${body.uf ?? null}, ${body.phone ?? null}, ${body.email ?? null},
            ${body.legalRepresentative ?? null}, ${body.legalRepresentativeTitle ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) => mapConstraint(e, CONSTRAINTS));
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'organization.created',
        entityType: 'organization',
        entityId: id,
        after: body,
      });
      return { id };
    });
  }

  @Patch(':id')
  @RequirePermission('core:organization:manage')
  @ZodBody(organizationUpdateSchema)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason, ...body } = parseBody(organizationUpdateSchema, raw);
    if (body.parentOrganizationId === id) {
      fieldError('parentOrganizationId', 'a entidade não pode ser superior a si mesma');
    }
    return this.tenantDb.run(tenant, async (tx) => {
      const before = toOrganization(await this.load(tx, id, true));
      await this.access.assertInScope(tx, tenant.membershipId, 'core:organization:manage', {
        organizationId: id,
      });
      const changes = Object.entries(body).filter(
        ([k, v]) => v !== undefined && FIELD_COLUMNS[k] && before[k as keyof Organization] !== v,
      );
      if (changes.length === 0) return { id };
      const sets = sql.join(
        changes.map(([k, v]) => sql`${sql.identifier(FIELD_COLUMNS[k]!)} = ${v as string | null}`),
        sql`, `,
      );
      await tx
        .execute(
          sql`update core.organizations set ${sets}, updated_by = ${tenant.userId}
                     where id = ${id}`,
        )
        .catch((e: unknown) => mapConstraint(e, CONSTRAINTS));
      await this.audit.record(tx, tenant, {
        action: 'organization.updated',
        entityType: 'organization',
        entityId: id,
        before: Object.fromEntries(changes.map(([k]) => [k, before[k as keyof Organization]])),
        after: Object.fromEntries(changes),
        reason,
      });
      return { id };
    });
  }

  /** Inativa ou reativa a entidade. A entidade principal do órgão não é inativada. */
  @Post(':id/status')
  @RequirePermission('core:organization:manage')
  @ZodBody(organizationStatusSchema)
  status(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(organizationStatusSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const org = await this.load(tx, id, true);
      await this.access.assertInScope(tx, tenant.membershipId, 'core:organization:manage', {
        organizationId: id,
      });
      if (org.status === body.status) {
        throw new ProblemException('invalidState', 'A entidade já está nesta situação.');
      }
      if (body.status === 'inactive' && org.is_primary) {
        throw new ProblemException(
          'invalidState',
          'A entidade principal do órgão não pode ser inativada.',
        );
      }
      await tx.execute(sql`update core.organizations
        set status = ${body.status}, updated_by = ${tenant.userId} where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'organization.status_changed',
        entityType: 'organization',
        entityId: id,
        before: { status: org.status },
        after: { status: body.status },
        reason: body.reason,
      });
      return { id };
    });
  }

  private async load(tx: Transaction, id: string, forUpdate = false): Promise<OrgRow> {
    const { rows } = await tx.execute<OrgRow>(sql`
      select ${COLUMNS}
      from core.organizations o join core.tenants t on t.id = o.tenant_id
      where o.id = ${id} and o.deleted_at is null
      ${forUpdate ? sql`for update of o` : sql``}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Entidade não encontrada.');
    return rows[0];
  }
}
