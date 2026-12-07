import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import type { PortalIdentity } from '../../../core/auth/auth.types';
import { PG_POOL } from '../../../infra/database/database.module';

/**
 * Resolve o `sub` do token do portal nas contas externas da pessoa, antes de existir contexto de
 * órgão. Usa a função SECURITY DEFINER do banco, que só devolve as contas do próprio `sub`.
 */
@Injectable()
export class PortalIdentityService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async resolve(subject: string): Promise<PortalIdentity[]> {
    const { rows } = await this.pool.query<{
      account_id: string;
      account_status: string;
      supplier_id: string;
      full_name: string;
      email: string;
      tenant_id: string;
      tenant_slug: string;
      tenant_name: string;
      tenant_status: string;
    }>('select * from contracts.portal_resolve_accounts($1)', [subject]);
    return rows.map((r) => ({
      accountId: r.account_id,
      accountStatus: r.account_status,
      supplierId: r.supplier_id,
      fullName: r.full_name,
      email: r.email,
      tenantId: r.tenant_id,
      tenantSlug: r.tenant_slug,
      tenantName: r.tenant_name,
      tenantStatus: r.tenant_status,
    }));
  }
}
