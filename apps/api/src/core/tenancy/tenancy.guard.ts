import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ProblemException } from '../../common/problem/problem.exception';
import {
  ALLOW_READ_ONLY_TENANT,
  IS_PUBLIC,
  NO_TENANT,
} from '../../common/policy/access-policy.decorators';
import { SUPPORT_MEMBERSHIP_ID } from '../access/access.service';
import { IdentityService, type SupportAccess } from './identity.service';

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
    const requested = req.headers[TENANT_HEADER];
    const slug = Array.isArray(requested) ? requested[0] : requested;

    // Acesso excepcional de suporte (fase 14): sem vínculo no órgão pedido, vale um acesso
    // aprovado pelo administrador do órgão, em vigor, e só para leitura.
    if (slug && !identity?.memberships.some((m) => m.tenantSlug === slug)) {
      const [support] = await this.identities.resolveSupport(req.auth.subject, slug);
      if (support) return this.supportContext(req, support);
    }

    if (!identity) throw new ProblemException('identityUnknown');
    if (identity.userStatus !== 'active') throw new ProblemException('userBlocked');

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

  private async supportContext(req: Request, support: SupportAccess): Promise<boolean> {
    if (!READ_METHODS.has(req.method)) {
      throw new ProblemException(
        'tenantReadOnly',
        'O acesso de suporte da NexMind é somente leitura.',
      );
    }
    const correlationId = typeof req.id === 'string' ? req.id : undefined;
    const userAgent = req.headers['user-agent']?.slice(0, 500);
    await this.identities.logSupportAccess({
      tenantId: support.tenantId,
      platformUserId: support.platformUserId,
      ip: req.ip,
      userAgent,
      correlationId,
    });
    req.tenant = {
      userId: support.platformUserId,
      tenantId: support.tenantId,
      tenantSlug: support.tenantSlug,
      tenantName: support.tenantName,
      membershipId: SUPPORT_MEMBERSHIP_ID,
      tenantStatus: support.tenantStatus,
      support: {
        grantId: support.grantId,
        fullName: support.fullName,
        email: support.email,
        expiresAt: support.expiresAt,
      },
      correlationId,
      ip: req.ip,
      userAgent,
    };
    return true;
  }
}
