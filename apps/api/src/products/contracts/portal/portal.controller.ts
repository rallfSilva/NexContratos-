import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type PortalContractDetail,
  type PortalContractSummary,
  type PortalMe,
  type PortalProfile,
  portalSessionSchema,
} from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import type { Request } from 'express';
import { AllowWhenReadOnly, Portal } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AccessLogService } from '../../../core/audit/access-log.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { RateLimit } from '../../../core/rate-limit/rate-limit.guard';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { PortalAccess } from './portal-access.service';

interface ContractRow extends Record<string, unknown> {
  id: string;
  number: string;
  object: string;
  status: string;
  starts_on: string;
  ends_on: string;
  organization_name: string;
  profile: PortalProfile;
  grant_valid_until: string | null;
  process_number: string | null;
  supplier_name: string;
}

const toSummary = (r: ContractRow): PortalContractSummary => ({
  id: r.id,
  number: r.number,
  object: r.object,
  status: r.status,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  organizationName: r.organization_name,
  profile: r.profile,
  grantValidUntil: r.grant_valid_until,
});

/** Só dados básicos do contrato; valor, unidade, gestor e fiscal dependem do órgão (entrega 2). */
const CONTRACT_COLUMNS = sql`
  c.id, c.number, c.object, c.status, c.starts_on::text as starts_on, c.ends_on::text as ends_on,
  o.name as organization_name, g.profile, g.valid_until::text as grant_valid_until,
  c.process_number, s.name as supplier_name`;

/**
 * Portal do Contratado: a pessoa externa vê só os contratos concedidos a ela. Toda consulta parte
 * das concessões da própria conta e passa por `contracts.portal_can_access`.
 */
@ApiTags('Portal do Contratado')
@Controller({ path: 'portal', version: '1' })
@RateLimit('portal')
export class PortalController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PortalAccess,
    private readonly accessLogs: AccessLogService,
  ) {}

  /** Quem é a pessoa e em quais órgãos ela tem conta. */
  @Get('me')
  @Portal({ tenant: false })
  me(@Req() req: Request): PortalMe {
    const accounts = req.portalAccounts ?? [];
    const first = accounts[0];
    if (!first) throw new ProblemException('identityUnknown');
    return {
      fullName: first.fullName,
      email: first.email,
      accounts: accounts.map((a) => ({
        tenantSlug: a.tenantSlug,
        tenantName: a.tenantName,
        status: a.accountStatus as PortalMe['accounts'][number]['status'],
      })),
    };
  }

  /** Registra a entrada no portal ou a troca de órgão (log de acesso). */
  @Post('session')
  @HttpCode(204)
  @Portal()
  @AllowWhenReadOnly()
  async session(@Req() req: Request, @Body() raw: unknown): Promise<void> {
    const body = parseBody(portalSessionSchema, raw ?? {});
    await this.accessLogs.record({
      event: body.event,
      tenantId: req.portal?.tenantId,
      portalAccountId: req.portal?.accountId,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      correlationId: typeof req.id === 'string' ? req.id : undefined,
    });
  }

  @Get('contracts')
  @Portal()
  contracts(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: PortalContractSummary[] }> {
    const accountId = tenant.external?.accountId;
    if (!accountId) throw new ProblemException('forbidden');
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<ContractRow>(sql`
        select ${CONTRACT_COLUMNS}
        from contracts.portal_contract_grants g
        join contracts.contracts c on c.tenant_id = g.tenant_id and c.id = g.contract_id
        join core.organizations o on o.tenant_id = c.tenant_id and o.id = c.organization_id
        join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
        where g.account_id = ${accountId} and g.revoked_at is null
          and contracts.portal_can_access(${accountId}, g.contract_id)
        order by c.ends_on desc, c.number`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('contracts/:id')
  @Portal()
  contract(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalContractDetail> {
    const accountId = tenant.external?.accountId;
    if (!accountId) throw new ProblemException('forbidden');
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.contractOr404(tx, req, id);
      const { rows } = await tx.execute<ContractRow>(sql`
        select ${CONTRACT_COLUMNS}
        from contracts.portal_contract_grants g
        join contracts.contracts c on c.tenant_id = g.tenant_id and c.id = g.contract_id
        join core.organizations o on o.tenant_id = c.tenant_id and o.id = c.organization_id
        join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
        where g.account_id = ${accountId} and g.contract_id = ${id} and g.revoked_at is null`);
      const r = rows[0];
      if (!r) throw new ProblemException('notFound', 'Contrato não encontrado.');
      return {
        ...toSummary(r),
        processNumber: r.process_number,
        supplierName: r.supplier_name,
        tenantName: tenant.tenantName,
      };
    });
  }
}
