import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ProblemException } from '../../common/problem/problem.exception';
import { IS_PUBLIC } from '../../common/policy/access-policy.decorators';
import { AccessLogService } from '../audit/access-log.service';
import { JwtVerifier } from './jwt-verifier.service';

/** Guard de autenticação (primeiro da cadeia). Separado dos guards de autorização. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: JwtVerifier,
    private readonly accessLogs: AccessLogService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true;
    }
    const req = context.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization;
    const [scheme, token] = header?.split(' ') ?? [];
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw new ProblemException('unauthenticated');

    try {
      req.auth = await this.verifier.verify(token);
    } catch {
      await this.accessLogs.record({
        event: 'login_failed',
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        correlationId: typeof req.id === 'string' ? req.id : undefined,
      });
      // Nunca detalhar o motivo (assinatura, expiração, audiência) para o cliente.
      throw new ProblemException('invalidToken');
    }
    return true;
  }
}
