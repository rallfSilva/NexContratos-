import { Controller, Get } from '@nestjs/common';
import { sql } from '@nexmind/database';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

interface OrgRow extends Record<string, unknown> {
  id: string;
  name: string;
  legal_name: string;
  cnpj: string;
  kind: string;
  is_primary: boolean;
  parent_organization_id: string | null;
  units: {
    id: string;
    name: string;
    acronym: string | null;
    parentId: string | null;
    isManagingUnit: boolean;
  }[];
}

@Controller({ path: 'organizations', version: '1' })
export class OrganizationController {
  constructor(private readonly tenantDb: TenantDb) {}

  /**
   * Entidades contratantes (cada CNPJ do órgão) com suas unidades. A hierarquia entre unidades vem
   * em `parentId`; o frontend monta a árvore.
   */
  @Get()
  @RequirePermission('core:org_unit:read')
  list(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<OrgRow>(sql`
        select o.id, o.name, o.legal_name, o.cnpj, o.kind, o.is_primary, o.parent_organization_id,
          coalesce((
            select jsonb_agg(jsonb_build_object(
                     'id', u.id, 'name', u.name, 'acronym', u.acronym,
                     'parentId', u.parent_id, 'isManagingUnit', u.is_managing_unit)
                   order by u.name)
            from core.organizational_units u
            where u.tenant_id = o.tenant_id and u.organization_id = o.id and u.deleted_at is null
          ), '[]'::jsonb) as units
        from core.organizations o
        where o.deleted_at is null
        order by o.is_primary desc, o.name
      `);
      return {
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          legalName: r.legal_name,
          cnpj: r.cnpj,
          kind: r.kind,
          isPrimary: r.is_primary,
          parentOrganizationId: r.parent_organization_id,
          units: r.units,
        })),
      };
    });
  }
}
