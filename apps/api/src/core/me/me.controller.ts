import { Controller, Get, Req } from '@nestjs/common';
import { sql } from '@nexmind/database';
import type { Request } from 'express';
import { AnyMember, NoTenant } from '../../common/policy/access-policy.decorators';
import type { AuthIdentity, TenantRequestContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { CurrentAuth, CurrentTenant } from '../tenancy/current-tenant.decorator';
import { IdentityService } from '../tenancy/identity.service';
import { TenantDb } from '../tenancy/tenant-db.service';

@Controller({ path: 'me', version: '1' })
export class MeController {
  constructor(
    private readonly identities: IdentityService,
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
  ) {}

  /** Órgãos em que o usuário autenticado tem vínculo ativo (para a tela de escolha). */
  @Get('tenants')
  @NoTenant()
  async tenants(@CurrentAuth() auth: AuthIdentity) {
    await this.identities.acceptInvitations(
      auth.subject,
      auth.emailVerified ? (auth.email ?? null) : null,
    );
    const identity = await this.identities.resolve(auth.subject);
    // Acessos de suporte aprovados e em vigor (equipe NexMind, fase 14), sem vínculo no órgão.
    const support = await this.identities.resolveSupport(auth.subject, null);
    const own = (identity?.memberships ?? []).map((m) => ({
      slug: m.tenantSlug,
      name: m.tenantName,
      status: m.tenantStatus,
    }));
    return {
      items: [
        ...own,
        ...support
          .filter((g) => !own.some((m) => m.slug === g.tenantSlug))
          .map((g) => ({
            slug: g.tenantSlug,
            name: g.tenantName,
            status: g.tenantStatus,
            support: { expiresAt: g.expiresAt },
          })),
      ],
    };
  }

  /** Quem sou eu no órgão escolhido: dados, permissões e módulos ativos do plano. */
  @Get()
  @AnyMember()
  async me(
    @CurrentAuth() auth: AuthIdentity,
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() _req: Request,
  ) {
    return this.tenantDb.run(tenant, async (tx) => {
      const permissions = await this.access.permissionCodes(tx, tenant.membershipId);
      const { rows } = await tx.execute<{ code: string }>(sql`
        select pm.code from core.product_modules pm
        where core.module_enabled(pm.code) order by pm.code
      `);
      // Aviso de manutenção da NexMind (Painel NexMind, fase 14), igual para todos os órgãos.
      const { rows: notice } = await tx.execute<{ value: { message: string; level: string } }>(
        sql`select value from core.platform_settings where key = 'maintenance_notice'`,
      );
      return {
        user: {
          id: tenant.userId,
          email: tenant.support?.email ?? auth.email ?? null,
          name: tenant.support?.fullName ?? auth.name ?? null,
        },
        support: tenant.support
          ? { grantId: tenant.support.grantId, expiresAt: tenant.support.expiresAt }
          : null,
        tenant: {
          slug: tenant.tenantSlug,
          name: tenant.tenantName,
          status: tenant.tenantStatus ?? 'active',
          readOnly: tenant.tenantStatus === 'suspended' || Boolean(tenant.support),
        },
        permissions,
        modules: rows.map((r) => r.code),
        maintenanceNotice: notice[0]?.value ?? null,
      };
    });
  }
}
