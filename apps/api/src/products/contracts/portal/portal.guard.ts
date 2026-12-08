import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { sql } from '@nexmind/database';
import type { Request } from 'express';
import {
  ALLOW_READ_ONLY_TENANT,
  IS_PORTAL,
  PORTAL_WITHOUT_TENANT,
} from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { ENV } from '../../../config/config.module';
import type { Env } from '../../../config/env';
import { AccessLogService } from '../../../core/audit/access-log.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { PortalIdentity, TenantRequestContext } from '../../../core/auth/auth.types';
import { TENANT_HEADER } from '../../../core/tenancy/tenancy.guard';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { PortalIdentityService } from './portal-identity.service';

/** Marca o contexto da pessoa externa: nenhum vínculo interno, nenhuma permissão interna. */
export const PORTAL_MEMBERSHIP_ID = '00000000-0000-0000-0000-0000000000e1';
export const PORTAL_MODULE = 'contracts.supplier_portal';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Guard das rotas `@Portal()`. Exige token do cliente do portal (o servidor do órgão recebe 403),
 * segundo fator, conta externa não suspensa no órgão escolhido e o módulo do portal ativo. Monta o
 * contexto do órgão com `external`, para o RLS e a auditoria valerem como em qualquer rota.
 */
@Injectable()
export class PortalGuard implements CanActivate {
  private readonly mfaRequired: boolean;

  constructor(
    private readonly reflector: Reflector,
    private readonly identities: PortalIdentityService,
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly accessLogs: AccessLogService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.mfaRequired = env.PORTAL_MFA_REQUIRED ?? env.NODE_ENV === 'production';
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (!this.reflector.getAllAndOverride<boolean>(IS_PORTAL, targets)) return true;

    const req = context.switchToHttp().getRequest<Request>();
    if (!this.env.PORTAL_ENABLED) {
      throw new ProblemException('unavailable', 'O Portal do Contratado não está ligado.');
    }
    if (!req.auth) throw new ProblemException('unauthenticated');
    if (req.auth.clientId !== this.env.PORTAL_CLIENT_ID) {
      await this.denied(req, undefined, undefined, 'token_interno');
      throw new ProblemException('forbidden', 'Esta área é só da contratada, pelo portal.');
    }
    if (this.mfaRequired && !req.auth.amr.includes('otp')) {
      throw new ProblemException(
        'mfaRequired',
        'A contratada entra no portal com verificação em duas etapas.',
      );
    }

    const accounts = await this.identities.resolve(req.auth.subject);
    if (accounts.length === 0) throw new ProblemException('identityUnknown');
    if (this.reflector.getAllAndOverride<boolean>(PORTAL_WITHOUT_TENANT, targets)) {
      req.portalAccounts = accounts;
      return true;
    }

    const requested = req.headers[TENANT_HEADER];
    const slug = Array.isArray(requested) ? requested[0] : requested;
    let account: PortalIdentity | undefined;
    if (slug) {
      account = accounts.find((a) => a.tenantSlug === slug);
      if (!account) {
        await this.denied(req, undefined, undefined, 'orgao_sem_conta');
        throw new ProblemException('tenantForbidden');
      }
    } else if (accounts.length === 1) {
      account = accounts[0];
    } else {
      throw new ProblemException('tenantRequired', 'Informe o órgão no cabeçalho X-Tenant.', {
        tenants: accounts.map((a) => ({ slug: a.tenantSlug, name: a.tenantName })),
      });
    }
    if (!account) throw new ProblemException('tenantForbidden');
    if (account.accountStatus === 'suspended') {
      await this.denied(req, account, undefined, 'conta_suspensa');
      throw new ProblemException('userBlocked', 'O acesso desta conta ao portal está suspenso.');
    }
    if (
      account.tenantStatus === 'suspended' &&
      !READ_METHODS.has(req.method) &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_READ_ONLY_TENANT, targets)
    ) {
      throw new ProblemException(
        'tenantReadOnly',
        'O acesso deste órgão está suspenso: é possível consultar, mas não enviar nada.',
      );
    }

    const tenant: TenantRequestContext = {
      userId: account.accountId,
      tenantId: account.tenantId,
      tenantSlug: account.tenantSlug,
      tenantName: account.tenantName,
      membershipId: PORTAL_MEMBERSHIP_ID,
      tenantStatus: account.tenantStatus,
      external: { accountId: account.accountId, supplierId: account.supplierId },
      correlationId: typeof req.id === 'string' ? req.id : undefined,
      ip: req.ip,
      userAgent: req.headers['user-agent']?.slice(0, 500),
    };
    const moduleOn = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ enabled: boolean }>(
        sql`select core.module_enabled(${PORTAL_MODULE}) as enabled`,
      );
      if (!rows[0]?.enabled) return false;
      // Primeiro acesso ativa a conta convidada; o último acesso é gravado no máximo a cada 5 min.
      const { rows: activated } = await tx.execute<{ id: string }>(sql`
        update contracts.portal_accounts
        set status = 'active', activated_at = now(), updated_by = ${account.accountId}
        where id = ${account.accountId} and status = 'invited'
        returning id`);
      if (activated[0]) {
        await this.audit.record(tx, tenant, {
          action: 'portal_account.activated',
          entityType: 'portal_account',
          entityId: account.accountId,
          after: { status: 'active' },
        });
      }
      await tx.execute(sql`
        update contracts.portal_accounts set last_access_at = now()
        where id = ${account.accountId}
          and (last_access_at is null or last_access_at < now() - interval '5 minutes')`);
      return true;
    });
    if (!moduleOn) {
      throw new ProblemException(
        'moduleNotEnabled',
        'O Portal do Contratado não está ativo neste órgão.',
      );
    }
    req.portal = { ...account, accountStatus: 'active' };
    req.tenant = tenant;
    return true;
  }

  private async denied(
    req: Request,
    account: PortalIdentity | undefined,
    resource: string | undefined,
    reason: string,
  ): Promise<void> {
    await this.accessLogs.record({
      event: 'access_denied',
      tenantId: account?.tenantId,
      portalAccountId: account?.accountId,
      details: { route: `${req.method} ${req.route?.path ?? req.path}`, resource, reason },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      correlationId: typeof req.id === 'string' ? req.id : undefined,
    });
  }
}
