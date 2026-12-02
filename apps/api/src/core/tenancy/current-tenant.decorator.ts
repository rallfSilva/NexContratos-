import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { ProblemException } from '../../common/problem/problem.exception';
import type { AuthIdentity, TenantRequestContext } from '../auth/auth.types';

/** Contexto do órgão da requisição (definido pelo TenancyGuard). */
export const CurrentTenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantRequestContext => {
    const tenant = ctx.switchToHttp().getRequest<Request>().tenant;
    if (!tenant) throw new ProblemException('tenantContextMissing');
    return tenant;
  },
);

/** Identidade autenticada (definida pelo AuthGuard). */
export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthIdentity => {
    const auth = ctx.switchToHttp().getRequest<Request>().auth;
    if (!auth) throw new ProblemException('unauthenticated');
    return auth;
  },
);
