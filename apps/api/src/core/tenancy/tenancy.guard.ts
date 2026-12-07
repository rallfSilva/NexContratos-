import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ProblemException } from '../../common/problem/problem.exception';
import {
  ALLOW_READ_ONLY_TENANT,
  IS_PUBLIC,
  NO_TENANT,
} from '../../common/policy/access-policy.decorators';
import { IdentityService } from './identity.service';

export const TENANT_HEADER = 'x-tenant';
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Escolhe o órgão da requisição. O cabeçalho X-Tenant (slug) é só uma PREFERÊNCIA entre os
 * vínculos do próprio usuário: a autorização vem da identidade autenticada mais o vínculo ativo
 * validado no banco. O tenant_id nunca é aceito do corpo nem de parâmetros da requisição.
 */
@Injectable()
export class TenancyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly identities: IdentityService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(NO_TENANT, targets)) return true;

    const req = context.switchToHttp().getRequest<Request>();
    if (!req.auth) throw new ProblemException('unauthenticated');

    await this.identities.acceptInvitations(
      req.auth.subject,
      req.auth.emailVerified ? (req.auth.email ?? null) : null,
    );
    const identity = await this.identities.resolve(req.auth.subject);
    if (!identity) throw new ProblemException('identityUnknown');
    if (identity.userStatus !== 'active') throw new ProblemException('userBlocked');

    const requested = req.headers[TENANT_HEADER];
    const slug = Array.isArray(requested) ? requested[0] : requested;

    let membership = identity.memberships.find((m) => m.tenantSlug === slug);
    if (slug && !membership) throw new ProblemException('tenantForbidden');
    if (!membership) {
      if (identity.memberships.length === 1) membership = identity.memberships[0];
      else if (identity.memberships.length === 0) throw new ProblemException('tenantForbidden');
      else {
        throw new ProblemException('tenantRequired', 'Informe o órgão no cabeçalho X-Tenant.', {
          tenants: identity.memberships.map((m) => ({ slug: m.tenantSlug, name: m.tenantName })),
        });
      }
    }
    if (!membership) throw new ProblemException('tenantForbidden');

    // Órgão suspenso (fase 14): consulta liberada, nenhuma gravação. A suspensão nunca apaga dados.
    if (
      membership.tenantStatus === 'suspended' &&
      !READ_METHODS.has(req.method) &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_READ_ONLY_TENANT, targets)
    ) {
      throw new ProblemException(
        'tenantReadOnly',
        'O acesso deste órgão está suspenso: é possível consultar, mas não alterar dados.',
      );
    }

    req.tenant = {
      userId: identity.userId,
      tenantId: membership.tenantId,
      tenantSlug: membership.tenantSlug,
      tenantName: membership.tenantName,
      membershipId: membership.membershipId,
      tenantStatus: membership.tenantStatus,
      correlationId: typeof req.id === 'string' ? req.id : undefined,
      ip: req.ip,
      userAgent: req.headers['user-agent']?.slice(0, 500),
    };
    return true;
  }
}
